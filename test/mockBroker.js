// A mock FinTekkers broker for tests: a @grpc/grpc-js server on 127.0.0.1:0
// (plaintext) with Portfolio, Security and Transaction CreateOrUpdate and
// Search and Price Search, kept in memory. It is seeded with USD (CASH/USD)
// and TBIL (EXCH_TICKER/TBIL) and no prices (seedPrice() adds them), refuses
// any call without the test key and tenant giftgrove, and records every call. Like FinTekkers, it builds the cash leg
// of each BUY and SELL: the leg comes back as the trade's child and as its own row.
import { randomUUID } from 'node:crypto';
import grpc from '@grpc/grpc-js';
import portfolioSvc from '@fintekkers/ledger-models/node/fintekkers/services/portfolio-service/portfolio_service_grpc_pb.js';
import securitySvc from '@fintekkers/ledger-models/node/fintekkers/services/security-service/security_service_grpc_pb.js';
import transactionSvc from '@fintekkers/ledger-models/node/fintekkers/services/transaction-service/transaction_service_grpc_pb.js';
import priceSvc from '@fintekkers/ledger-models/node/fintekkers/services/price-service/price_service_grpc_pb.js';
import pricePb from '@fintekkers/ledger-models/node/fintekkers/models/price/price_pb.js';
import priceKindPb from '@fintekkers/ledger-models/node/fintekkers/models/price/price_kind_pb.js';
import priceSourcePb from '@fintekkers/ledger-models/node/fintekkers/models/price/price_source_pb.js';
import localTimestampPb from '@fintekkers/ledger-models/node/fintekkers/models/util/local_timestamp_pb.js';
import timestampPb from 'google-protobuf/google/protobuf/timestamp_pb.js';
import portfolioPb from '@fintekkers/ledger-models/node/fintekkers/models/portfolio/portfolio_pb.js';
import securityPb from '@fintekkers/ledger-models/node/fintekkers/models/security/security_pb.js';
import transactionPb from '@fintekkers/ledger-models/node/fintekkers/models/transaction/transaction_pb.js';
import transactionTypePb from '@fintekkers/ledger-models/node/fintekkers/models/transaction/transaction_type_pb.js';
import identifierPb from '@fintekkers/ledger-models/node/fintekkers/models/security/identifier/identifier_pb.js';
import identifierTypePb from '@fintekkers/ledger-models/node/fintekkers/models/security/identifier/identifier_type_pb.js';
import fieldPb from '@fintekkers/ledger-models/node/fintekkers/models/position/field_pb.js';
import uuidPb from '@fintekkers/ledger-models/node/fintekkers/models/util/uuid_pb.js';
import createPortfolioResPb from '@fintekkers/ledger-models/node/fintekkers/requests/portfolio/create_portfolio_response_pb.js';
import queryPortfolioResPb from '@fintekkers/ledger-models/node/fintekkers/requests/portfolio/query_portfolio_response_pb.js';
import querySecurityResPb from '@fintekkers/ledger-models/node/fintekkers/requests/security/query_security_response_pb.js';
import createTransactionResPb from '@fintekkers/ledger-models/node/fintekkers/requests/transaction/create_transaction_response_pb.js';
import queryTransactionResPb from '@fintekkers/ledger-models/node/fintekkers/requests/transaction/query_transaction_response_pb.js';
import queryPriceResPb from '@fintekkers/ledger-models/node/fintekkers/requests/price/query_price_response_pb.js';
import {
  createFintekkersClient, uuidToProto, uuidFromProto, decimalToProto, decimalFromProto, dateToProto, transactionFromProto, TENANT,
} from '../src/handlers/fintekkersClient.js';
import { portfolioUuid } from '../src/handlers/ledgerSteps.js';

export const TEST_KEY = 'test-key-0123456789';
const { TransactionTypeProto } = transactionTypePb;
const { IdentifierTypeProto } = identifierTypePb;
const { FieldProto } = fieldPb;

// Exact decimal product: '8.5324' x '49.81' -> '424.998844'.
function times(a, b) {
  const parse = (s) => {
    const [w, f = ''] = s.replace('-', '').split('.');
    return { n: BigInt(w + f) * (s.startsWith('-') ? -1n : 1n), scale: f.length };
  };
  const x = parse(a);
  const y = parse(b);
  const n = x.n * y.n;
  const scale = x.scale + y.scale;
  const s = (n < 0n ? -n : n).toString().padStart(scale + 1, '0');
  return `${n < 0n ? '-' : ''}${scale ? `${s.slice(0, -scale)}.${s.slice(-scale)}` : s}`;
}

function security(idType, id, description) {
  const identifier = new identifierPb.IdentifierProto()
    .setIdentifierType(IdentifierTypeProto[idType])
    .setIdentifierValue(id);
  return new securityPb.SecurityProto()
    .setUuid(uuidToProto(randomUUID()))
    .setDescription(description)
    .setIdentifiersList([identifier]);
}

// securities: which of 'USD' and 'TBIL' exist. cashLegs: build trade cash legs.
export async function startBroker({ key = TEST_KEY, securities = ['USD', 'TBIL'], cashLegs = true } = {}) {
  const calls = [];
  const received = []; // each transaction as the API sent it, before any cash leg
  const portfolios = new Map(); // uuid -> PortfolioProto
  const transactions = []; // TransactionProto, in booking order (legs included)
  const legIds = new Set();
  const secs = [];
  if (securities.includes('USD')) secs.push(security('CASH', 'USD', 'US dollar'));
  if (securities.includes('TBIL')) secs.push(security('EXCH_TICKER', 'TBIL', 'Short-term Treasury fund'));
  const usd = secs.find((s) => s.getIdentifiersList()[0].getIdentifierValue() === 'USD');
  const prices = []; // PriceProto

  // Every call must carry the test key and tenant giftgrove.
  function check(call, service, method) {
    const md = call.metadata;
    const record = { service, method, key: md.get('x-api-key')[0] ?? null, tenant: md.get('x-fintekkers-tenant')[0] ?? null };
    calls.push(record);
    // Echoes the key it got, as a careless upstream might: the client must redact it.
    if (record.key !== key) return { code: grpc.status.UNAUTHENTICATED, details: `bad api key ${record.key}` };
    if (record.tenant !== TENANT) return { code: grpc.status.PERMISSION_DENIED, details: `tenant ${record.tenant} not allowed` };
    return null;
  }

  const unary = (service, method, fn) => (call, callback) => {
    const err = check(call, service, method);
    if (err) return callback(err);
    try {
      return callback(null, fn(call.request));
    } catch (e) {
      return callback({ code: grpc.status.INVALID_ARGUMENT, details: e.message });
    }
  };
  const streaming = (service, method, fn) => (call) => {
    const err = check(call, service, method);
    if (err) {
      call.emit('error', err);
      return;
    }
    call.write(fn(call.request));
    call.end();
  };

  const uuidsOf = (req) => new Set(req.getUuidsList().map(uuidFromProto));
  const filterValue = (filter, field, decode) => {
    const entry = filter?.getFiltersList().find((f) => f.getField() === field);
    return entry ? decode(entry.getFieldValuePacked().getValue_asU8()) : null;
  };

  function addTransaction(tx) {
    const uuid = uuidFromProto(tx.getUuid());
    if (transactions.some((t) => uuidFromProto(t.getUuid()) === uuid)) throw new Error(`transaction ${uuid} already exists`);
    if (!portfolios.has(uuidFromProto(tx.getPortfolio().getUuid()))) throw new Error('unknown portfolio');
    const type = tx.getTransactionType();
    transactions.push(tx);
    if (cashLegs && (type === TransactionTypeProto.BUY || type === TransactionTypeProto.SELL)) {
      const amount = times(decimalFromProto(tx.getQuantity()), decimalFromProto(tx.getPrice().getPrice()));
      const leg = new transactionPb.TransactionProto()
        .setUuid(uuidToProto(randomUUID()))
        .setPortfolio(tx.getPortfolio())
        .setSecurity(usd)
        .setTransactionType(type === TransactionTypeProto.BUY ? TransactionTypeProto.WITHDRAWAL : TransactionTypeProto.DEPOSIT)
        .setQuantity(decimalToProto(amount))
        .setTradeDate(tx.getTradeDate())
        .setSettlementDate(tx.getSettlementDate())
        .setPositionStatus(tx.getPositionStatus())
        .setTradeName(`${tx.getTradeName()} cash`);
      tx.setChildtransactionsList([leg]);
      transactions.push(leg);
      legIds.add(uuidFromProto(leg.getUuid()));
    }
    return tx;
  }

  const server = new grpc.Server();
  server.addService(portfolioSvc.PortfolioService, {
    createOrUpdate: unary('Portfolio', 'CreateOrUpdate', (req) => {
      const p = req.getCreatePortfolioInput();
      portfolios.set(uuidFromProto(p.getUuid()), p);
      return new createPortfolioResPb.CreatePortfolioResponseProto().setPortfolioResponseList([p]);
    }),
    search: streaming('Portfolio', 'Search', (req) => {
      const ids = uuidsOf(req);
      return new queryPortfolioResPb.QueryPortfolioResponseProto()
        .setPortfolioResponseList([...portfolios].filter(([id]) => ids.has(id)).map(([, p]) => p));
    }),
  });
  server.addService(securitySvc.SecurityService, {
    search: streaming('Security', 'Search', (req) => {
      const wanted = filterValue(req.getSearchSecurityInput(), FieldProto.IDENTIFIER, (b) => identifierPb.IdentifierProto.deserializeBinary(b));
      const found = secs.filter((s) => s.getIdentifiersList().some((i) => wanted &&
        i.getIdentifierType() === wanted.getIdentifierType() && i.getIdentifierValue() === wanted.getIdentifierValue()));
      return new querySecurityResPb.QuerySecurityResponseProto().setSecurityResponseList(found);
    }),
  });
  server.addService(transactionSvc.TransactionService, {
    createOrUpdate: unary('Transaction', 'CreateOrUpdate', (req) => {
      received.push(transactionFromProto(req.getCreateTransactionInput()));
      return new createTransactionResPb.CreateTransactionResponseProto().setTransactionResponse(addTransaction(req.getCreateTransactionInput()));
    }),
    search: streaming('Transaction', 'Search', (req) => {
      const ids = uuidsOf(req);
      const portfolio = filterValue(req.getSearchTransactionInput(), FieldProto.PORTFOLIO_ID, (b) => uuidFromProto(uuidPb.UUIDProto.deserializeBinary(b)));
      const rows = transactions.filter((t) => (ids.size ? ids.has(uuidFromProto(t.getUuid())) : uuidFromProto(t.getPortfolio().getUuid()) === portfolio));
      return new queryTransactionResPb.QueryTransactionResponseProto().setTransactionResponseList(rows);
    }),
  });
  server.addService(priceSvc.PriceService, {
    search: streaming('Price', 'Search', (req) => {
      const security = filterValue(req.getSearchPriceInput(), FieldProto.SECURITY_ID, (b) => uuidFromProto(uuidPb.UUIDProto.deserializeBinary(b)));
      return new queryPriceResPb.QueryPriceResponseProto()
        .setPriceResponseList(prices.filter((p) => uuidFromProto(p.getSecurity().getUuid()) === security));
    }),
  });
  const port = await new Promise((resolve, reject) => {
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, p) => (err ? reject(err) : resolve(p)));
  });
  const target = `127.0.0.1:${port}`;
  const clients = [];

  const plain = (t) => transactionFromProto(t);
  const isLeg = (t) => legIds.has(uuidFromProto(t.getUuid()));

  return {
    target,
    calls,
    received,
    // A client for this broker, as the API makes it (closed by stop()).
    client(opts = {}) {
      const c = createFintekkersClient({ apiKey: key, target, ...opts });
      clients.push(c);
      return c;
    },
    // Transactions the API created (cash legs excluded), as plain rows.
    created: () => transactions.filter((t) => !isLeg(t)).map(plain),
    portfolioNames: () => [...portfolios.values()].map((p) => p.getPortfolioName()),
    rowsIn: (name) => transactions.filter((t) => uuidFromProto(t.getPortfolio().getUuid()) === portfolioUuid(name)).map(plain),
    // Seeds a portfolio (by name, with the API's fixed uuid) and rows into it:
    // cash rows, or with security: 'TBIL' a trade at r.price.
    seed(name, rows = []) {
      const uuid = portfolioUuid(name);
      if (!portfolios.has(uuid)) portfolios.set(uuid, new portfolioPb.PortfolioProto().setUuid(uuidToProto(uuid)).setPortfolioName(name));
      for (const r of rows) {
        const sec = r.security === 'TBIL' ? secs.find((x) => x.getIdentifiersList()[0].getIdentifierValue() === 'TBIL') : usd;
        addTransaction(new transactionPb.TransactionProto()
          .setUuid(uuidToProto(r.uuid ?? randomUUID()))
          .setPortfolio(portfolios.get(uuid))
          .setSecurity(sec)
          .setPrice(new pricePb.PriceProto().setPrice(decimalToProto(r.price ?? '1')).setSecurity(sec))
          .setTransactionType(TransactionTypeProto[r.type])
          .setQuantity(decimalToProto(r.quantity))
          .setTradeDate(dateToProto(r.tradeDate ?? '2026-11-22'))
          .setSettlementDate(dateToProto(r.tradeDate ?? '2026-11-22'))
          .setTradeName(r.tradeName ?? 'Seeded'));
      }
    },
    // Seeds a price for 'USD' or 'TBIL' as of 21:00 UTC on date. kind and
    // source are PriceKindProto and PriceSourceProto names.
    seedPrice({ id = 'TBIL', price, date, kind = 'CLOSE', source = 'MARKET' }) {
      const sec = secs.find((x) => x.getIdentifiersList()[0].getIdentifierValue() === id);
      const ts = new timestampPb.Timestamp().setSeconds(Date.parse(`${date}T21:00:00Z`) / 1000);
      prices.push(new pricePb.PriceProto()
        .setUuid(uuidToProto(randomUUID()))
        .setAsOf(new localTimestampPb.LocalTimestampProto().setTimestamp(ts).setTimeZone('UTC'))
        .setPrice(decimalToProto(price))
        .setSecurity(sec)
        .setPriceKind(priceKindPb.PriceKindProto[kind])
        .setPriceSource(priceSourcePb.PriceSourceProto[source]));
    },
    async stop() {
      for (const c of clients) c.close();
      await new Promise((resolve) => server.tryShutdown(resolve));
    },
  };
}
