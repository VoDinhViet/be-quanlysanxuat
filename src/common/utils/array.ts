export function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const group = map.get(key(item));
    if (group) {
      group.push(item);
    } else {
      map.set(key(item), [item]);
    }
  }
  return map;
}
