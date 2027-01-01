struct SegTree {
    int n;
    vector<long long> t;
    explicit SegTree(int n) : n(n), t(2 * n) {}
    void set(int i, long long v) {
        t[i += n] = v;
        for (i /= 2; i; i /= 2) t[i] = t[i * 2] + t[i * 2 + 1];
    }
    long long sum(int l, int r) const {
        long long ans = 0;
        for (l += n, r += n; l < r; l /= 2, r /= 2) {
            if (l & 1) ans += t[l++];
            if (r & 1) ans += t[--r];
        }
        return ans;
    }
};
