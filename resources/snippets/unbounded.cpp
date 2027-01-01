long long unbounded(int W, const vector<pair<int,int>>& items) {
    vector<long long> dp(W + 1);
    for (auto [w,v] : items) {
        for (int j = w; j <= W; ++j)
            dp[j] = max(dp[j], dp[j-w] + v);
    }
    return dp[W];
}
