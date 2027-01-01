assert(first_ge({},1)==0 && first_ge({-1,1,1},1)==1);
assert(prefix_sum({INT_MAX,INT_MAX}).back()==2LL*INT_MAX);
assert(range_add(3,{{0,3,2},{1,3,-3}})==vector<long long>({2,-1,-1}));
assert(Prefix2D({{1,2},{3,4}}).sum(0,1,2,2)==6);
assert(compress_values({4,-1,4})==vector<int>({1,0,1}));
assert(longest_at_most({0,0,1},0)==2);
assert(next_greater({2,2,3})==vector<int>({2,2,-1}));
assert(window_max({4,2,1,5},2)==vector<int>({4,2,5}));
assert(window_max({},1).empty());
SparseTable table({4,-1,5,6});
assert(table.query(0,4)==-1 && table.query(3,4)==6);
Trie words;
words.insert("abc");
words.insert("abc");
assert(words.count("abc")==2 && words.count("ab")==0);
vector<vector<int>> graph={{1,2},{0},{},{}};
assert(bfs(graph,0)==vector<int>({0,1,1,-1}));
assert(dfs(graph,0)==vector<int>({0,1,2}));
assert(!topo(graph) && *topo({{1},{2},{}})==vector<int>({0,1,2}));
assert(!kruskal(3, {{1,0,1}}) && *kruskal(2, {{3,0,1},{-1,1,0}})==-1);
auto comp=tarjan(graph);
assert(comp[0]==comp[1] && comp[0]!=comp[2] && comp[2]!=comp[3]);
LCA lca({{1,2},{0,3},{0},{1}},0);
assert(lca.query(3,2)==0 && lca.query(3,1)==1 && lca.query(3,3)==3);
assert(knapsack(4,{{2,3}})==3 && unbounded(4,{{2,3}})==6);
assert(lis({})==0 && lis({2,2,2})==1);
assert(z_function("aaaa")==vector<int>({0,3,2,1}));
assert(z_function("").empty());
auto [g,x,y]=exgcd(1234,124);
assert(g==2 && x*1234+y*124==g);
assert(sieve(1).empty() && sieve(12)==vector<int>({2,3,5,7,11}));
assert(qpow(LLONG_MAX,0,1)==0 && qpow(INT_MAX-1,2,INT_MAX)==1);
mt19937 rng(145718);
for (int trial=0; trial<100; ++trial) {
    int n=1+rng()%16;
    vector<int> a(n),color(n);
    iota(color.begin(),color.end(),0);
    DSU d(n);
    Fenwick bit(n);
    SegTree st(n);
    LazySeg lazy(n);
    for (int k=0;k<50;++k) {
        int u=rng()%n, v=rng()%n;
        int old=color[u], dest=color[v];
        assert(d.unite(u,v)==(old!=dest));
        for (int& c:color) if (c==old) c=dest;
        for (int i=0;i<n;++i) assert((color[i]==dest)==(d.find(i)==d.find(v)));
        if (u>v) swap(u,v);
        int delta=int(rng()%100)-50;
        lazy.add(u,v+1,delta);
        for (int i=u;i<=v;++i) {
            a[i]+=delta;
            bit.add(i+1,delta);
            st.set(i,a[i]);
        }
        int l=rng()%(n+1), r=rng()%(n+1);
        if(l>r) swap(l,r);
        long long want=accumulate(a.begin()+l,a.begin()+r,0LL);
        assert(lazy.sum(l,r)==want && st.sum(l,r)==want && bit.sum(r)-bit.sum(l)==want);
    }
    vector<int> dp(n,1);
    for(int i=0;i<n;++i) for(int j=0;j<i;++j)
        if(a[i]>a[j]) dp[i]=max(dp[i],dp[j]+1);
    assert(lis(a)==*max_element(dp.begin(),dp.end()));
    string s,p;
    for(int i=0;i<n;++i) s+=char('a'+rng()%3);
    for(int i=0;i<trial%5;++i) p+=char('a'+rng()%3);
    vector<int> expected;
    for(int i=0;i<=n;++i) if(s.compare(i,p.size(),p)==0) expected.push_back(i);
    assert(kmp(s,p)==expected);
    int base=int(rng()%50)-25, mod=1+rng()%1000;
    long long result=1%mod;
    for(int i=0;i<trial;++i) result=(result*base%mod+mod)%mod;
    assert(qpow(base,trial,mod)==result);
    vector<vector<pair<int,int>>> edges(n);
    vector<vector<long long>> dist(n,vector<long long>(n,1LL<<62));
    for(int i=0;i<n;++i) dist[i][i]=0;
    for(int i=0;i<n*2;++i) {
        int u=rng()%n,v=rng()%n,w=rng()%100;
        edges[u].push_back({v,w});
        dist[u][v]=min(dist[u][v],(long long)w);
    }
    dist=floyd(dist);
    for(int i=0;i<n;++i) assert(dijkstra(edges,i)==dist[i]);
}
