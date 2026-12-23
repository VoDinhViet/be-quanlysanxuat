export function hasFields(fields: object): boolean {
  return Object.values(fields).some((value) => value !== undefined);
}
