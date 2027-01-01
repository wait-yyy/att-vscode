int longest_at_most(const vector<int>& a, long long k) {
    int best = 0, left = 0;
    long long sum = 0;
    for (int r = 0; r < (int)a.size(); ++r) {
        sum += a[r];
        while (sum > k) sum -= a[left++];
        best = max(best, r - left + 1);
    }
    return best;
}
