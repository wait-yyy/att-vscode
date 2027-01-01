def qpow(a, b, mod):
    a %= mod
    result = 1 % mod
    while b > 0:
        if b & 1:
            result = result * a % mod
        a = a * a % mod
        b >>= 1
    return result
