vector<int> sieve(int n) {
    vector<bool> marked(n + 1);
    vector<int> primes;
    for (int i = 2; i <= n; ++i) if (!marked[i]) {
        primes.push_back(i);
        for (long long j = 1LL*i*i; j <= n; j += i) marked[j] = true;
    }
    return primes;
}
