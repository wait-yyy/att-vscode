vector<long long> dijkstra(const vector<vector<pair<int,int>>>& g, int s) {
    using State = pair<long long,int>;
    priority_queue<State, vector<State>, greater<State>> q;
    vector<long long> d(g.size(), 1LL << 62);
    d[s] = 0;
    q.push({0,s});
    while (!q.empty()) {
        auto [dist,u] = q.top();
        q.pop();
        if (dist != d[u]) continue;
        for (auto [v,w] : g[u]) {
            if (dist + w < d[v]) {
                d[v] = dist + w;
                q.push({d[v],v});
            }
        }
    }
    return d;
}
