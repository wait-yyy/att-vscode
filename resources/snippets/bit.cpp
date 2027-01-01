struct Fenwick {
    vector<long long> t;
    explicit Fenwick(int n) : t(n + 1) {}
    void add(int i, long long v) {
        for (; i > 0 && i < (int)t.size(); i += i & -i) t[i] += v;
    }
    long long sum(int i) const {
        long long s = 0;
        for (; i > 0; i -= i & -i) s += t[i];
        return s;
    }
};
