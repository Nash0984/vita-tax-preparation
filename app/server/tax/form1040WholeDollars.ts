/** Form 1040 instructions: round a completed line from cents to whole dollars. */
export function form1040WholeDollars(cents: number): number {
  if (!Number.isSafeInteger(cents)) {
    throw new Error('Form 1040 amounts must be integer cents');
  }
  const magnitude = Math.abs(cents);
  const dollars = Math.floor(magnitude / 100) + (magnitude % 100 >= 50 ? 1 : 0);
  return cents < 0 && dollars !== 0 ? -dollars : dollars;
}
