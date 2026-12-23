// The one FinTekkers client: gRPC over TLS to api.fintekkers.org as tenant
// giftgrove. This is the only module that knows the host or reads the key
// (FINTEKKERS_API_KEY, from the tenant secrets). No env var can change the host
// or the tenant; tests pass a loopback target to their mock broker in code.
//
// Callers see plain objects only: decimals are strings, dates are ISO strings,
// uuids are strings. Errors are LedgerErrors with the key redacted.
import grpc from '@grpc/grpc-js';
import anyPb from 'google-protobuf/google/protobuf/any_pb.js';
import portfolioSvc from '@fintekkers/ledger-models/node/fintekkers/services/portfolio-service/portfolio_service_grpc_pb.js';
import securitySvc from '@fintekkers/ledger-models/node/fintekkers/services/security-service/security_service_grpc_pb.js';
import transactionSvc from '@fintekkers/ledger-models/node/fintekkers/services/transaction-service/transaction_service_grpc_pb.js';
import priceSvc from '@fintekkers/ledger-models/node/fintekkers/services/price-service/price_service_grpc_pb.js';
import portfolioPb from '@fintekkers/ledger-models/node/fintekkers/models/portfolio/portfolio_pb.js';
import transactionPb from '@fintekkers/ledger-models/node/fintekkers/models/transaction/transaction_pb.js';
import transactionTypePb from '@fintekkers/ledger-models/node/fintekkers/models/transaction/transaction_type_pb.js';
import identifierPb from '@fintekkers/ledger-models/node/fintekkers/models/security/identifier/identifier_pb.js';
import identifierTypePb from '@fintekkers/ledger-models/node/fintekkers/models/security/identifier/identifier_type_pb.js';
import pricePb from '@fintekkers/ledger-models/node/fintekkers/models/price/price_pb.js';
import priceTypePb from '@fintekkers/ledger-models/node/fintekkers/models/price/price_type_pb.js';
import priceKindPb from '@fintekkers/ledger-models/node/fintekkers/models/price/price_kind_pb.js';
import priceSourcePb from '@fintekkers/ledger-models/node/fintekkers/models/price/price_source_pb.js';
import strategyPb from '@fintekkers/ledger-models/node/fintekkers/models/strategy/strategy_pb.js';
import allocationPb from '@fintekkers/ledger-models/node/fintekkers/models/strategy/strategy_allocation_pb.js';
import positionStatusPb from '@fintekkers/ledger-models/node/fintekkers/models/position/position_status_pb.js';
import positionFilterPb from '@fintekkers/ledger-models/node/fintekkers/models/position/position_filter_pb.js';
import positionUtilPb from '@fintekkers/ledger-models/node/fintekkers/models/position/position_util_pb.js';
import fieldPb from '@fintekkers/ledger-models/node/fintekkers/models/position/field_pb.js';
import uuidPb from '@fintekkers/ledger-models/node/fintekkers/models/util/uuid_pb.js';
import decimalPb from '@fintekkers/ledger-models/node/fintekkers/models/util/decimal_value_pb.js';
import localDatePb from '@fintekkers/ledger-models/node/fintekkers/models/util/local_date_pb.js';
import localTimestampPb from '@fintekkers/ledger-models/node/fintekkers/models/util/local_timestamp_pb.js';
import timestampPb from 'google-protobuf/google/protobuf/timestamp_pb.js';
import objectTypePb from '@fintekkers/ledger-models/node/fintekkers/models/util/object_type_pb.js';
import createPortfolioReqPb from '@fintekkers/ledger-models/node/fintekkers/requests/portfolio/create_portfolio_request_pb.js';
import queryPortfolioReqPb from '@fintekkers/ledger-models/node/fintekkers/requests/portfolio/query_portfolio_request_pb.js';
import querySecurityReqPb from '@fintekkers/ledger-models/node/fintekkers/requests/security/query_security_request_pb.js';
import createTransactionReqPb from '@fintekkers/ledger-models/node/fintekkers/requests/transaction/create_transaction_request_pb.js';
import queryTransactionReqPb from '@fintekkers/ledger-models/node/fintekkers/requests/transaction/query_transaction_request_pb.js';
import queryPriceReqPb from '@fintekkers/ledger-models/node/fintekkers/requests/price/query_price_request_pb.js';

export const HOST = 'api.fintekkers.org:443';
export const TENANT = 'giftgrove';
const LOOPBACK_RE = /^127\.0\.0\.1:\d{1,5}$/;
const CALL_TIMEOUT_MS = 15000;

const { TransactionTypeProto } = transactionTypePb;
const { IdentifierTypeProto } = identifierTypePb;
const { StrategyRoleProto } = strategyPb;
const { PositionStatusProto } = positionStatusPb;
const { ObjectTypeProto } = objectTypePb;
const { FieldProto } = fieldPb;
const { PositionFilterOperator } = positionUtilPb;
const { PriceKindProto } = priceKindPb;
const { PriceSourceProto } = priceSourcePb;
const PRICE_PAGE_LIMIT = 1000;

export class LedgerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
  }
}

// ---- Plain values <-> protos (shared with the mock broker in test/) ----

export function uuidToProto(uuid) {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new RangeError(`not a uuid: ${uuid}`);
  return new uuidPb.UUIDProto().setRawUuid(Uint8Array.from(Buffer.from(hex, 'hex')));
}

export function uuidFromProto(proto) {
  const hex = Buffer.from(proto.getRawUuid_asU8()).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// '424.998844' -> unscaled two's-complement big-endian bytes and a scale.
export function decimalToProto(decimal) {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(decimal));
  if (!m) throw new RangeError(`not a decimal: ${decimal}`);
  const frac = m[3] ?? '';
  let n = BigInt(m[2] + frac) * (m[1] ? -1n : 1n);
  const bytes = [];
  for (;;) {
    const byte = Number(n & 0xffn);
    bytes.unshift(byte);
    n >>= 8n;
    if ((n === 0n && (byte & 0x80) === 0) || (n === -1n && (byte & 0x80) !== 0)) break;
  }
  return new decimalPb.DecimalValueProto().setUnscaledValue(Uint8Array.from(bytes)).setScale(frac.length);
}

export function decimalFromProto(proto) {
  if (!proto) return null;
  const bytes = proto.getUnscaledValue_asU8();
  if (!bytes.length) return null;
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  if (bytes[0] & 0x80) n -= 1n << BigInt(8 * bytes.length);
  const scale = proto.getScale();
  const negative = n < 0n;
  const s = (negative ? -n : n).toString().padStart(scale + 1, '0');
  const out = scale ? `${s.slice(0, -scale)}.${s.slice(-scale)}` : s;
  return negative ? `-${out}` : out;
}

export function dateToProto(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new localDatePb.LocalDateProto().setYear(y).setMonth(m).setDay(d);
}

export function dateFromProto(proto) {
  if (!proto) return null;
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(proto.getYear(), 4)}-${pad(proto.getMonth())}-${pad(proto.getDay())}`;
}

function nowProto() {
  const ms = Date.now();
  const ts = new timestampPb.Timestamp().setSeconds(Math.floor(ms / 1000)).setNanos((ms % 1000) * 1e6);
  return new localTimestampPb.LocalTimestampProto().setTimestamp(ts).setTimeZone('UTC');
}

const enumName = (e, value) => Object.keys(e).find((k) => e[k] === value) ?? 'UNKNOWN';

function enumValue(e, name, what) {
  if (!Object.hasOwn(e, name)) throw new RangeError(`unknown ${what} ${name}`);
  return e[name];
}

function packAny(message, typeName) {
  const any = new anyPb.Any();
  any.pack(message.serializeBinary(), typeName);
  return any;
}

function equalsFilter(field, message, typeName) {
  const entry = new positionUtilPb.FieldMapEntry()
    .setField(field)
    .setOperator(PositionFilterOperator.EQUALS)
    .setFieldValuePacked(packAny(message, typeName));
  return new positionFilterPb.PositionFilterProto().setObjectType(ObjectTypeProto.OBJECT_TYPE_POSITION_FILTER).setFiltersList([entry]);
}

// A TransactionProto -> the plain row the booking code reads.
export function transactionFromProto(tx) {
  const allocation = tx.getStrategyAllocation()?.getAllocationsList()[0]?.getKey();
  const security = tx.getSecurity();
  return {
    uuid: tx.getUuid() ? uuidFromProto(tx.getUuid()) : null,
    portfolioUuid: tx.getPortfolio()?.getUuid() ? uuidFromProto(tx.getPortfolio().getUuid()) : null,
    securityUuid: security?.getUuid() ? uuidFromProto(security.getUuid()) : null,
    type: enumName(TransactionTypeProto, tx.getTransactionType()),
    quantity: decimalFromProto(tx.getQuantity()),
    price: decimalFromProto(tx.getPrice()?.getPrice()),
    tradeDate: dateFromProto(tx.getTradeDate()),
    settleDate: dateFromProto(tx.getSettlementDate()),
    tradeName: tx.getTradeName(),
    role: allocation ? enumName(StrategyRoleProto, allocation.getRole()) : null,
    positionStatus: enumName(PositionStatusProto, tx.getPositionStatus()),
    isCancelled: tx.getIsCancelled(),
    children: tx.getChildtransactionsList().map(transactionFromProto),
  };
}

// The price to show among a security's prices: the latest CLOSE, else the
// latest other price. Trade reports and placeholders are never a market price.
// Returns { price, date } (date is the UTC day of the price's as_of) or null.
export function latestPriceOf(prices) {
  const secondsOf = (p) => p.getAsOf()?.getTimestamp()?.getSeconds() ?? null;
  const usable = prices.filter((p) => secondsOf(p) !== null && decimalFromProto(p.getPrice()) !== null &&
    p.getPriceSource() !== PriceSourceProto.TRADE_REPORT && p.getPriceSource() !== PriceSourceProto.PLACEHOLDER);
  const latest = (list) => list.reduce((best, p) => (!best || secondsOf(p) > secondsOf(best) ? p : best), null);
  const found = latest(usable.filter((p) => p.getPriceKind() === PriceKindProto.CLOSE)) ?? latest(usable);
  if (!found) return null;
  // '49.810000' -> '49.81': trailing zeros are only the price's scale.
  const price = decimalFromProto(found.getPrice()).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return { price, date: new Date(secondsOf(found) * 1000).toISOString().slice(0, 10) };
}

// ---- The client ----

// apiKey defaults to the tenant secret. Returns null when there is no key, so
// the API runs with bookings off. target is HOST (TLS) or, for tests only,
// 127.0.0.1:<port> (plaintext); anything else throws.
export function createFintekkersClient({ apiKey = process.env.FINTEKKERS_API_KEY, target = HOST } = {}) {
  if (target !== HOST && !LOOPBACK_RE.test(String(target))) {
    throw new Error('FinTekkers client: only api.fintekkers.org (or a loopback test broker) is allowed');
  }
  if (!apiKey) return null;
  const credentials = target === HOST ? grpc.credentials.createSsl() : grpc.credentials.createInsecure();
  const portfolios = new portfolioSvc.PortfolioClient(target, credentials);
  const securities = new securitySvc.SecurityClient(target, credentials);
  const transactions = new transactionSvc.TransactionClient(target, credentials);
  const prices = new priceSvc.PriceClient(target, credentials);
  // Full protos as FinTekkers returned them, so transactions carry them as sent.
  const portfolioCache = new Map();
  const securityCache = new Map();

  const redact = (s) => String(s ?? '').split(apiKey).join('[redacted]');
  const toLedgerError = (method, err) => {
    const code = typeof err?.code === 'number' ? enumName(grpc.status, err.code) : 'INTERNAL';
    return new LedgerError(code, redact(`FinTekkers ${method} failed (${code}): ${err?.details || err?.message || 'no details'}`));
  };
  const metadata = () => {
    const md = new grpc.Metadata();
    md.set('x-api-key', apiKey);
    md.set('x-fintekkers-tenant', TENANT);
    return md;
  };
  const options = () => ({ deadline: Date.now() + CALL_TIMEOUT_MS });

  function unary(client, method, request) {
    return new Promise((resolve, reject) => {
      client[method](request, metadata(), options(), (err, res) => (err ? reject(toLedgerError(method, err)) : resolve(res)));
    });
  }

  // Search streams responses; follows nextPageToken until the last page.
  async function search(client, label, makeRequest, rowsOf) {
    const rows = [];
    let pageToken = '';
    do {
      const request = makeRequest().setPageToken(pageToken);
      pageToken = await new Promise((resolve, reject) => {
        let next = '';
        const stream = client.search(request, metadata(), options());
        stream.on('data', (res) => {
          rows.push(...rowsOf(res));
          next = res.getNextPageToken() || next;
        });
        stream.on('error', (err) => reject(toLedgerError(label, err)));
        stream.on('end', () => resolve(next));
      });
    } while (pageToken);
    return rows;
  }

  async function portfolioProto(uuid) {
    if (portfolioCache.has(uuid)) return portfolioCache.get(uuid);
    const [found] = await search(portfolios, 'Portfolio.Search', () => new queryPortfolioReqPb.QueryPortfolioRequestProto()
      .setObjectType(ObjectTypeProto.OBJECT_TYPE_QUERY_PORTFOLIO_REQUEST)
      .setUuidsList([uuidToProto(uuid)])
      .setAsOf(nowProto()), (res) => res.getPortfolioResponseList().filter((p) => p.getUuid() && uuidFromProto(p.getUuid()) === uuid));
    if (found) portfolioCache.set(uuid, found);
    return found ?? null;
  }

  return {
    target,

    async findPortfolio(uuid) {
      const p = await portfolioProto(uuid);
      return p ? { uuid, name: p.getPortfolioName() } : null;
    },

    async createPortfolio({ uuid, name }) {
      const portfolio = new portfolioPb.PortfolioProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_PORTFOLIO)
        .setUuid(uuidToProto(uuid))
        .setAsOf(nowProto())
        .setPortfolioName(name);
      const res = await unary(portfolios, 'createOrUpdate', new createPortfolioReqPb.CreatePortfolioRequestProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_CREATE_PORTFOLIO_REQUEST)
        .setCreatePortfolioInput(portfolio));
      const saved = res.getPortfolioResponseList()[0] ?? portfolio;
      portfolioCache.set(uuid, saved);
      return { uuid, name };
    },

    // idType 'CASH' or 'EXCH_TICKER'. Never creates a security.
    async findSecurity({ idType, id }) {
      const cacheKey = `${idType}/${id}`;
      if (securityCache.has(cacheKey)) return securityCache.get(cacheKey).plain;
      const identifier = new identifierPb.IdentifierProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_IDENTIFIER)
        .setIdentifierType(enumValue(IdentifierTypeProto, idType, 'identifier type'))
        .setIdentifierValue(id);
      const filter = equalsFilter(FieldProto.IDENTIFIER, identifier, 'fintekkers.models.security.IdentifierProto');
      const [found] = await search(securities, 'Security.Search', () => new querySecurityReqPb.QuerySecurityRequestProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_QUERY_SECURITY_REQUEST)
        .setSearchSecurityInput(filter)
        .setAsOf(nowProto()), (res) => res.getSecurityResponseList());
      if (!found || !found.getUuid()) return null;
      const plain = { uuid: uuidFromProto(found.getUuid()), idType, id };
      securityCache.set(cacheKey, { plain, proto: found });
      return plain;
    },

    async findTransaction(uuid) {
      const rows = await search(transactions, 'Transaction.Search', () => new queryTransactionReqPb.QueryTransactionRequestProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_QUERY_TRANSACTION_REQUEST)
        .setUuidsList([uuidToProto(uuid)])
        .setAsOf(nowProto()), (res) => res.getTransactionResponseList());
      const found = rows.map(transactionFromProto).find((t) => t.uuid === uuid);
      return found ?? null;
    },

    async listTransactions(portfolioUuid) {
      const filter = equalsFilter(FieldProto.PORTFOLIO_ID, uuidToProto(portfolioUuid), 'fintekkers.models.util.UUIDProto');
      const rows = await search(transactions, 'Transaction.Search', () => new queryTransactionReqPb.QueryTransactionRequestProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_QUERY_TRANSACTION_REQUEST)
        .setSearchTransactionInput(filter)
        .setAsOf(nowProto()), (res) => res.getTransactionResponseList());
      return rows.map(transactionFromProto);
    },

    // The security's latest price in the week to now (a read only), as
    // latestPriceOf() picks it: { price, date } or null when there is none.
    async latestPrice(securityUuid) {
      const filter = equalsFilter(FieldProto.SECURITY_ID, uuidToProto(securityUuid), 'fintekkers.models.util.UUIDProto');
      const rows = await search(prices, 'Price.Search', () => new queryPriceReqPb.QueryPriceRequestProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_QUERY_PRICE_REQUEST)
        .setSearchPriceInput(filter)
        .setAsOf(nowProto())
        .setHorizon(queryPriceReqPb.PriceHorizonProto.PRICE_HORIZON_1_WEEK)
        .setLimit(PRICE_PAGE_LIMIT), (res) => res.getPriceResponseList());
      return latestPriceOf(rows);
    },

    // tx: { uuid, portfolioUuid, security: { idType, id }, type, quantity,
    // price, tradeDate, settleDate, tradeName, role }. No child transactions:
    // FinTekkers builds the cash leg of a trade.
    async createTransaction(tx) {
      const portfolio = await portfolioProto(tx.portfolioUuid);
      if (!portfolio) throw new LedgerError('NOT_FOUND', `FinTekkers portfolio ${tx.portfolioUuid} not found in tenant ${TENANT}`);
      const security = securityCache.get(`${tx.security.idType}/${tx.security.id}`)?.proto;
      if (!security) throw new LedgerError('NOT_FOUND', `FinTekkers security ${tx.security.idType}/${tx.security.id} not looked up`);
      const strategy = new strategyPb.StrategyProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_STRATEGY)
        .setStrategyName(tx.role)
        .setRole(enumValue(StrategyRoleProto, tx.role, 'strategy role'));
      const allocation = new allocationPb.StrategyAllocationProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_STRATEGY_ALLOCATION)
        .setAllocationsList([new allocationPb.MapFieldEntry().setKey(strategy).setValue(decimalToProto('1'))]);
      const price = new pricePb.PriceProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_PRICE)
        .setPrice(decimalToProto(tx.price))
        .setPriceType(priceTypePb.PriceTypeProto.ABSOLUTE)
        .setSecurity(security);
      const transaction = new transactionPb.TransactionProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_TRANSACTION)
        .setUuid(uuidToProto(tx.uuid))
        .setAsOf(nowProto())
        .setPortfolio(portfolio)
        .setSecurity(security)
        .setTransactionType(enumValue(TransactionTypeProto, tx.type, 'transaction type'))
        .setQuantity(decimalToProto(tx.quantity))
        .setPrice(price)
        .setTradeDate(dateToProto(tx.tradeDate))
        .setSettlementDate(dateToProto(tx.settleDate))
        .setPositionStatus(PositionStatusProto.EXECUTED)
        .setTradeName(tx.tradeName)
        .setStrategyAllocation(allocation);
      const res = await unary(transactions, 'createOrUpdate', new createTransactionReqPb.CreateTransactionRequestProto()
        .setObjectType(ObjectTypeProto.OBJECT_TYPE_CREATE_TRANSACTION_REQUEST)
        .setCreateTransactionInput(transaction));
      const saved = res.getTransactionResponse();
      return { uuid: saved?.getUuid() ? uuidFromProto(saved.getUuid()) : tx.uuid };
    },

    close() {
      for (const c of [portfolios, securities, transactions, prices]) c.close();
    },
  };
}
