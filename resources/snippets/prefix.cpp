vector<long long> prefix_sum(const vector<int>& a) {
    vector<long long> p(a.size() + 1);
    for (int i = 0; i < (int)a.size(); ++i) p[i + 1] = p[i] + a[i];
    return p;
}
