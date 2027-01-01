vector<vector<long long>> floyd(vector<vector<long long>> d) {
    const long long inf = 1LL << 62;
    int n = d.size();
    for (int k = 0; k < n; ++k)
        for (int i = 0; i < n; ++i) if (d[i][k] != inf)
            for (int j = 0; j < n; ++j) if (d[k][j] != inf)
                d[i][j] = min(d[i][j], d[i][k] + d[k][j]);
    return d;
}
