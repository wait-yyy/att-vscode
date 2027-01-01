struct SparseTable {
    vector<vector<int>> t;
    vector<int> lg;
    explicit SparseTable(const vector<int>& a) : t(1, a), lg(a.size()+1) {
        int n = a.size();
        for (int i = 2; i <= n; ++i) lg[i] = lg[i/2] + 1;
        for (int k = 1; k <= lg[n]; ++k) {
            int half = 1 << (k-1);
            t.emplace_back(n - 2*half + 1);
            for (int i = 0; i + 2*half <= n; ++i)
                t[k][i] = min(t[k-1][i], t[k-1][i+half]);
        }
    }
    int query(int l, int r) const {
        int k = lg[r-l];
        return min(t[k][l], t[k][r-(1<<k)]);
    }
};
