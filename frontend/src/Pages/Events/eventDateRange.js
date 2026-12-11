function localDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const [, year, month, day] = match.map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);

  if (
    year < 1 ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) return null;
  return date;
}

export function manualDateBounds(fromValue, toValue) {
  const from = fromValue ? localDay(fromValue) : null;
  const to = toValue ? localDay(toValue) : null;

  if ((fromValue && !from) || (toValue && !to)) {
    return { error: "Enter a valid From and To date." };
  }
  if (from && to && from > to) {
    return { error: "The From date must be on or before the To date." };
  }

  const bounds = {};
  if (from) bounds.from = from.toISOString();
  if (to) {
    // The API's 'to' is inclusive. Advance by a local calendar day, not 24 hours.
    to.setDate(to.getDate() + 1);
    to.setHours(0, 0, 0, 0);
    bounds.to = new Date(to.getTime() - 1).toISOString();
  }
  return { bounds };
}

export function recentDateBounds(hours, now = Date.now()) {
  return {
    from: new Date(now - hours * 60 * 60 * 1000).toISOString(),
    to: new Date(now).toISOString(),
  };
}
