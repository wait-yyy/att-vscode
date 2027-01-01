vector<int> tarjan(const vector<vector<int>>& g) {
    int n = g.size(), timer = 0, count = 0;
    vector<int> num(n), low(n), comp(n,-1), st;
    auto visit = [&](auto&& self, int u) -> void {
        num[u] = low[u] = ++timer;
        st.push_back(u);
        for (int v : g[u]) {
            if (!num[v]) {
                self(self, v);
                low[u] = min(low[u], low[v]);
            } else if (comp[v] < 0) low[u] = min(low[u], num[v]);
        }
        if (num[u] != low[u]) return;
        while (true) {
            int v = st.back();
            st.pop_back();
            comp[v] = count;
            if (u == v) break;
        }
        ++count;
    };
    for (int i = 0; i < n; ++i) if (!num[i]) visit(visit,i);
    return comp;
}
