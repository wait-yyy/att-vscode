int qpow(long long a, long long b, int mod) {
    a = (a % mod + mod) % mod;
    long long result = 1 % mod;
    while (b > 0) {
        if (b & 1) result = result * a % mod;
        a = a * a % mod;
        b >>= 1;
    }
    return result;
}
