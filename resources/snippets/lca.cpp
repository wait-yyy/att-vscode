struct LCA {
    vector<vector<int>> up;
    vector<int> depth;
    LCA(const vector<vector<int>>& g, int root) : depth(g.size(), -1) {
        int n = g.size();
        up.assign(1, vector<int>(n, root));
        vector<int> order{root};
        depth[root] = 0;
        for (int i = 0; i < (int)order.size(); ++i) {
            int u = order[i];
            for (int v : g[u]) if (depth[v] < 0) {
                up[0][v] = u;
                depth[v] = depth[u] + 1;
                order.push_back(v);
            }
        }
        for (int k = 1; (1LL << k) <= n; ++k) {
            up.emplace_back(n);
            for (int v = 0; v < n; ++v)
                up[k][v] = up[k-1][up[k-1][v]];
        }
    }
    int query(int u, int v) const {
        if (depth[u] < depth[v]) swap(u, v);
        for (int k = (int)up.size()-1; k >= 0; --k)
            if (depth[up[k][u]] >= depth[v]) u = up[k][u];
        if (u == v) return u;
        for (int k = (int)up.size()-1; k >= 0; --k) {
            if (up[k][u] != up[k][v]) {
                u = up[k][u];
                v = up[k][v];
            }
        }
        return up[0][u];
    }
};
