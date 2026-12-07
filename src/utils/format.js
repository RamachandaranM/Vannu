/* Indian rupee formatting with lakh/crore grouping — ₹1,23,456.78 */
const inrFmt = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const inr = (n) => `₹${inrFmt.format(Number(n ?? 0))}`;

/* "Oct 16–18, 2026" — estimated delivery window = today + `min`..`max` working
   days. Sundays are skipped because dispatch/delivery runs Monday–Saturday. */
export const deliveryWindow = (min = 4, max = 7) => {
  const addWorkingDays = (days) => {
    const d = new Date();
    let added = 0;
    while (added < days) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0) added += 1;
    }
    return d;
  };
  const fmt = (d) => d.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
  const start = addWorkingDays(min);
  const end = addWorkingDays(max);
  const startYear = start.getFullYear();
  const endYear = end.getFullYear();
  const startLabel = startYear === endYear ? fmt(start) : `${fmt(start)}, ${startYear}`;
  return `${startLabel}–${fmt(end)}, ${endYear}`;
};
