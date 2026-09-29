async function testLiveAPI() {
  console.log('--- TESTING LIVE BACKEND ENDPOINTS ---');

  // 1. Health check
  const healthRes = await fetch('http://localhost:5001/api/health');
  const health = await healthRes.json();
  console.log('1. Health Check:', health.success ? '✅ OK' : '❌ FAILED');

  // 2. Events Search endpoint with exact keyword
  const searchRes1 = await fetch('http://localhost:5001/api/search/events?q=Shakespeare&limit=5');
  const search1 = await searchRes1.json();
  console.log('2. Search "Shakespeare":', search1.success && search1.data.events.length > 0 ? '✅ OK' : '❌ FAILED');
  if (search1.data?.events?.[0]) {
    const e = search1.data.events[0];
    console.log(`   Top Result: "${e.title}" | Engine: ${search1.data.engine} | Score: ${e.final_score}`);
    console.log(`   Card Fields -> StartDate: ${e.start_date}, Category: ${e.category_name}, City: ${e.city_name}, Price: ${e.seat_categories?.[0]?.price}`);
  }

  // 3. Search with query + category filter
  const searchRes2 = await fetch('http://localhost:5001/api/search/events?q=Shakespeare&category=tech-conference');
  const search2 = await searchRes2.json();
  console.log('3. Search "Shakespeare" + category "tech-conference":', search2.success && search2.data.events.length > 0 ? '✅ OK' : '❌ FAILED');

  // 4. Search with query + conflicting category (should return 0)
  const searchRes3 = await fetch('http://localhost:5001/api/search/events?q=Shakespeare&category=comedy');
  const search3 = await searchRes3.json();
  console.log('4. Search "Shakespeare" + category "comedy" (conflicting):', search3.data.events.length === 0 ? '✅ OK (0 hits)' : '❌ FAILED');

  // 5. Home trending events (future bookable events)
  const trendingRes = await fetch('http://localhost:5001/api/home/trending?limit=3');
  const trending = await trendingRes.json();
  console.log('5. Home Trending Events:', trending.success && trending.data.events.length > 0 ? `✅ OK (${trending.data.events.length} future events found)` : '❌ FAILED');

  console.log('--- ALL LIVE BACKEND ENDPOINT CHECKS COMPLETE ---');
}

testLiveAPI().catch(console.error);
