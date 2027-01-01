def prefix_sum(a):
    p = [0]
    for value in a:
        p.append(p[-1] + value)
    return p
