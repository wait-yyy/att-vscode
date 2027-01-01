vector<int> compress_values(vector<int> a) {
    auto keys = a;
    sort(keys.begin(), keys.end());
    keys.erase(unique(keys.begin(), keys.end()), keys.end());
    for (int& x : a) x = lower_bound(keys.begin(), keys.end(), x) - keys.begin();
    return a;
}
