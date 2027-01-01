struct LazySeg {
    int n;
    vector<long long> tree, lazy;
    explicit LazySeg(int n) : n(n), tree(4*n), lazy(4*n) {}

    void apply(int p, int len, long long v) {
        tree[p] += v * len;
        lazy[p] += v;
    }
    long long visit(int p, int l, int r, int a, int b, long long v) {
        if (a >= r || b <= l || l == r) return 0;
        if (a <= l && r <= b) {
            apply(p, r - l, v);
            return tree[p];
        }
        int m = l + (r - l) / 2;
        apply(p*2, m-l, lazy[p]);
        apply(p*2+1, r-m, lazy[p]);
        lazy[p] = 0;
        long long left = visit(p*2, l, m, a, b, v);
        long long right = visit(p*2+1, m, r, a, b, v);
        tree[p] = tree[p*2] + tree[p*2+1];
        return left + right;
    }
    void add(int l, int r, long long v) { visit(1, 0, n, l, r, v); }
    long long sum(int l, int r) { return visit(1, 0, n, l, r, 0); }
};
