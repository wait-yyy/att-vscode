vector<int> kmp(const string& s, const string& p) {
    int n = s.size(), m = p.size();
    vector<int> pi(m), ans;
    if (!m) {
        for (int i = 0; i <= n; ++i) ans.push_back(i);
        return ans;
    }
    for (int i = 1, j = 0; i < m; ++i) {
        while (j && p[i] != p[j]) j = pi[j-1];
        if (p[i] == p[j]) ++j;
        pi[i] = j;
    }
    for (int i = 0, j = 0; i < n; ++i) {
        while (j && s[i] != p[j]) j = pi[j-1];
        if (s[i] == p[j]) ++j;
        if (j == m) {
            ans.push_back(i-m+1);
            j = pi[j-1];
        }
    }
    return ans;
}
