def sieve(n):
    marked = bytearray(n + 1)
    primes = []
    for i in range(2, n + 1):
        if not marked[i]:
            primes.append(i)
            for j in range(i * i, n + 1, i):
                marked[j] = 1
    return primes
