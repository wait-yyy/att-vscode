vector<int> dfs(const vector<vector<int>>& g, int s) {
    vector<char> seen(g.size());
    vector<int> st{s}, order;
    while (!st.empty()) {
        int u = st.back();
        st.pop_back();
        if (seen[u]) continue;
        seen[u] = true;
        order.push_back(u);
        for (int i = (int)g[u].size()-1; i >= 0; --i)
            if (!seen[g[u][i]]) st.push_back(g[u][i]);
    }
    return order;
}
