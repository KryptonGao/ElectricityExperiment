export class DisjointSet {
  private parent = new Map<number, number>();

  find(node: number): number {
    let root = node;
    for (let parent = this.parent.get(root); parent !== undefined; parent = this.parent.get(root)) root = parent;
    while (node !== root) {
      const parent = this.parent.get(node)!;
      this.parent.set(node, root);
      node = parent;
    }
    return root;
  }

  union(first: number, second: number): void {
    const firstRoot = this.find(first);
    const secondRoot = this.find(second);
    if (firstRoot !== secondRoot) this.parent.set(firstRoot, secondRoot);
  }
}
