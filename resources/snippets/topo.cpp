optional<vector<int>> topo(const vector<vector<int>>& g) {
    int n = g.size();
    vector<int> degree(n), order;
    for (const auto& edges : g)
        for (int v : edges) ++degree[v];
    for (int i = 0; i < n; ++i) if (!degree[i]) order.push_back(i);
    for (int i = 0; i < (int)order.size(); ++i)
        for (int v : g[order[i]]) if (--degree[v] == 0) order.push_back(v);
    if ((int)order.size() != n) return nullopt;
    return order;
}
