struct Prefix2D {
    vector<vector<long long>> p;
    explicit Prefix2D(const vector<vector<int>>& a) {
        int n = a.size(), m = n ? a[0].size() : 0;
        p.assign(n + 1, vector<long long>(m + 1));
        for (int i = 0; i < n; ++i)
            for (int j = 0; j < m; ++j)
                p[i+1][j+1] = p[i+1][j] + p[i][j+1] - p[i][j] + a[i][j];
    }
    long long sum(int x, int y, int u, int v) const {
        return p[u][v] - p[x][v] - p[u][y] + p[x][y];
    }
};
