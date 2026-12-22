// Mock card payments in test mode. Plain JavaScript: no provider, no network,
// no keys. Only the two documented test cards are accepted, and only the last
// 4 digits ever leave this function.

export const TEST_CARDS = {
  success: '4242 4242 4242 4242',
  decline: '4000 0000 0000 0002',
};

export function charge({ cardNumber }) {
  const digits = typeof cardNumber === 'string' ? cardNumber.replace(/ /g, '') : '';
  if (digits === TEST_CARDS.success.replace(/ /g, '')) return { ok: true, last4: digits.slice(-4) };
  if (digits === TEST_CARDS.decline.replace(/ /g, '')) {
    return { ok: false, code: 'card_declined', message: 'Your test card was declined. Nothing was charged.' };
  }
  return { ok: false, code: 'card_rejected', message: 'Please pay with one of the two test cards.' };
}
