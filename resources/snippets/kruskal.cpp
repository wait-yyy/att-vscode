optional<long long> kruskal(int n, vector<tuple<int,int,int>> edges) {
    vector<int> p(n, -1);
    auto root = [&](int u) {
        while (p[u] >= 0) {
            if (p[p[u]] >= 0) p[u] = p[p[u]];
            u = p[u];
        }
        return u;
    };
    sort(edges.begin(), edges.end());
    long long cost = 0;
    int components = n;
    for (auto [w,u,v] : edges) {
        int a = root(u), b = root(v);
        if (a == b) continue;
        if (p[a] > p[b]) swap(a,b);
        p[a] += p[b];
        p[b] = a;
        cost += w;
        --components;
    }
    if (components > 1) return nullopt;
    return cost;
}
