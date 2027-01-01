from bisect import bisect_left


def first_ge(a, x):
    return bisect_left(a, x)
