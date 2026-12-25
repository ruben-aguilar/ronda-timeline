// The surveys use little-endian 16-bit words. Subtraction and addition wrap
// at 16 bits, so large jumps between scan lines also round-trip exactly.
export const surveyFields = { dem: 1, trees: 3, gorge: 3 } as const;
export type Survey = keyof typeof surveyFields;

export function packSurvey(name: Survey, raw: Int16Array, columns: number) {
  const fields = surveyFields[name], count = raw.length / fields;
  if (!Number.isInteger(count) || !count) throw new Error(`Invalid ${name} survey size`);
  const packed = new Int16Array(raw.length);
  if (name === "dem") {
    for (let i = 0; i < raw.length; i++) packed[i] = raw[i] - (i >= columns ? raw[i - columns] : 0);
  } else {
    // Group fields for compression. Both files are in scan-line order.
    for (let j = 0; j < fields; j++) {
      let last = 0;
      for (let i = 0; i < count; i++) {
        const value = raw[i * fields + j];
        packed[j * count + i] = value - last;
        last = value;
      }
    }
  }
  return packed;
}

export function unpackSurvey(name: Survey, packed: Int16Array, columns: number) {
  if (name === "dem") {
    for (let i = columns; i < packed.length; i++) packed[i] += packed[i - columns];
    return packed;
  }
  const raw = new Int16Array(packed.length);
  const fields = surveyFields[name], count = raw.length / fields;
  for (let j = 0; j < fields; j++) {
    let value = 0;
    for (let i = 0; i < count; i++) {
      value += packed[j * count + i];
      raw[i * fields + j] = value;
    }
  }
  return raw;
}
