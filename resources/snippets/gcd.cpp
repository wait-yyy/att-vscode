tuple<int,long long,long long> exgcd(int a, int b) {
    if (!b) return {a,1,0};
    auto [g,x,y] = exgcd(b, a % b);
    return {g, y, x - (a / b) * y};
}
