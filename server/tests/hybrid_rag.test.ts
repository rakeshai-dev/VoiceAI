import { RAGEngine } from '../src/services/rag';
import { cosineSimilarity } from '../src/services/embeddings';

describe('Hybrid Semantic Vector RAG', () => {
  test('matches paraphrased queries with zero overlapping keywords via semantic concept expansion', async () => {
    const engine = new RAGEngine();
    const agentId = 'agent_hybrid_test_' + Date.now();
    const doc = await engine.ingestText(
      agentId,
      'Acme Support Policy',
      'policy.txt',
      'txt',
      180,
      'Acme offers a 45-day no-questions-asked refund on all orders. Priority support code is VOICE-2026-VIP. Hours are Monday to Friday 9 AM to 7 PM IST.'
    );

    try {
      // Zero exact keyword overlap: "money back" -> matches "refund"
      const refundMatch = engine.search(agentId, 'Can I get my money back?', 2, 0.15, false);
      expect(refundMatch.length).toBeGreaterThan(0);
      expect(refundMatch[0].title).toBe('Acme Support Policy');
      expect(refundMatch[0].match_mode).toBe('hybrid_semantic');

      // Zero exact keyword overlap: "When are you open?" -> matches "Hours ... Monday to Friday"
      const hoursMatch = engine.search(agentId, 'When are you open?', 2, 0.15, false);
      expect(hoursMatch.length).toBeGreaterThan(0);
      expect(hoursMatch[0].title).toBe('Acme Support Policy');
    } finally {
      await engine.deleteDocument(doc.id);
    }
  });

  test('fuses dense vector embeddings with lexical score when embeddings are present', async () => {
    const engine = new RAGEngine();
    const agentId = 'agent_vec_test_' + Date.now();
    const doc = await engine.ingestText(
      agentId,
      'Warranty Guide',
      'warranty.txt',
      'txt',
      100,
      'Defective hardware receives an instant replacement within 48 hours.'
    );

    try {
      const chunks = engine.getChunksForDoc(doc.id);
      chunks[0].embedding = [0.9, 0.1, 0.0, 0.0];

      // Query has no lexical overlap ("xylophone"), but strong dense vector alignment
      const results = engine.search(agentId, 'xylophone', 2, 0.15, false, [0.95, 0.05, 0.0, 0.0]);
      expect(results.length).toBe(1);
      expect(results[0].match_mode).toBe('hybrid_vector');
      expect(results[0].score).toBeGreaterThan(0.5);
      expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 5);
    } finally {
      await engine.deleteDocument(doc.id);
    }
  });

  test('shares one uploaded document across multiple linked agents without duplicating chunks', async () => {
    const engine = new RAGEngine();
    const agentA = 'agent_shared_a_' + Date.now();
    const agentB = 'agent_shared_b_' + Date.now();
    const agentC = 'agent_unlinked_c_' + Date.now();
    const doc = await engine.ingestText(
      agentA,
      'Shared Company FAQ',
      'faq.txt',
      'txt',
      120,
      'Enterprise support is available Monday to Friday 9 AM to 7 PM IST with a 45-day refund.'
    );

    try {
      // Before linking: only Agent A matches
      expect(engine.search(agentA, 'money back', 2, 0.15, false).length).toBe(1);
      expect(engine.search(agentB, 'money back', 2, 0.15, false).length).toBe(0);

      // Link Agent B to the same document
      const linked = await engine.linkDocumentAgents(doc.id, [agentA, agentB]);
      expect(linked?.linked_agent_ids).toEqual([agentB]);
      expect(engine.getChunksForDoc(doc.id).length).toBe(1);

      // Now Agent A and Agent B both retrieve it; unlinked Agent C still cannot
      expect(engine.search(agentA, 'money back', 2, 0.15, false)[0].title).toBe('Shared Company FAQ');
      expect(engine.search(agentB, 'money back', 2, 0.15, false)[0].title).toBe('Shared Company FAQ');
      expect(engine.search(agentC, 'money back', 2, 0.15, false).length).toBe(0);
    } finally {
      await engine.deleteDocument(doc.id);
    }
  });
});
