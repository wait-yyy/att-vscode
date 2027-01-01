vector<int> window_max(const vector<int>& a, int k) {
    vector<int> out;
    deque<int> q;
    if (k <= 0) return out;
    for (int i = 0; i < (int)a.size(); ++i) {
        if (!q.empty() && q.front() <= i - k) q.pop_front();
        while (!q.empty() && a[q.back()] <= a[i]) q.pop_back();
        q.push_back(i);
        if (i >= k - 1) out.push_back(a[q.front()]);
    }
    return out;
}
