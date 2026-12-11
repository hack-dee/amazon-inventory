export function chooseLatest(candidates, label, now = new Date()) {
  if (!candidates.length) throw new Error(`No ${label} candidates are available.`);
  if (candidates.some(candidate => !(candidate.date instanceof Date) || !Number.isFinite(candidate.date.getTime()))) {
    throw new Error(`Could not verify the date for every ${label} candidate. Inspect the source dates, then retry.`);
  }
  const sorted = [...candidates].sort((a, b) => b.date - a.date);
  if (sorted[0].date.getTime() > now.getTime()) {
    throw new Error(`The latest ${label} has a future date; verify the source and retry.`);
  }
  if (sorted.length > 1 && sorted[0].date.getTime() === sorted[1].date.getTime()) {
    throw new Error(`Several ${label} candidates share the latest date. Resolve the ambiguity at the source and retry.`);
  }
  return sorted[0];
}
