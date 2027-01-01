vector<long long> range_add(int n, const vector<tuple<int,int,int>>& ops) {
    vector<long long> d(n + 1);
    for (auto [l, r, v] : ops) {
        d[l] += v;
        d[r] -= v;
    }
    for (int i = 1; i < n; ++i) d[i] += d[i - 1];
    d.pop_back();
    return d;
}
