const { hybridSearch } = require('../server/searchEngine');

const testCases = [
  "Find that reel about turning an old phone into a PC dashboard.",
  "Show me the reel about free cloud gaming.",
  "Find the AI coding tool I saved last month.",
  "There was a reel about learning programming. I forgot its name.",
  "Show me all my saved reels about website development.",
  "Find that Japanese cooking video I saved a few months ago.",
  "Show me reels related to mathematics and JEE preparation.",
  "padhai ke reels dikhao jo maine save kiye the",
  "khana banane ki recipe waale reel"
];

console.log('=== Running Hybrid Search Engine Test Suite ===\n');

for (const query of testCases) {
  const result = hybridSearch(query, { limit: 3 });
  console.log(`\n🔎 QUERY: "${query}"`);
  console.log(`   Found ${result.resultsCount} matches (scanned ${result.totalCandidatesScanned} candidates)`);
  if (result.detectedDateLabel) console.log(`   Date Filter: ${result.detectedDateLabel}`);

  result.results.forEach((r, idx) => {
    console.log(`   [#${idx+1}] @${r.author_username} (${r.shortcode}) [Score: ${r.hybridScore}]`);
    console.log(`       Caption: ${r.caption.replace(/\n/g, ' ').slice(0, 90)}...`);
    console.log(`       Reason: ${r.matchReason}`);
  });
}
