import twitterText from 'twitter-text';

export function analyzePostText(content: string): { valid: boolean; weightedLength: number; hasUrl: boolean } {
  const parsed = twitterText.parseTweet(content);
  return { valid: parsed.valid, weightedLength: parsed.weightedLength, hasUrl: twitterText.extractUrls(content).length > 0 };
}
