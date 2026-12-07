import unittest
from benchmark import metrics


class MetricsTest(unittest.TestCase):
    def test_perfect_ranking(self):
        result = metrics(["a", "b"], {"a": 3, "b": 1, "c": 0}, 2)
        self.assertEqual(result["precision"], 1)
        self.assertEqual(result["ndcg"], 1)
        self.assertEqual(result["recall"], 1)

    def test_short_and_empty_rankings(self):
        self.assertEqual(metrics(["a"], {"a": 1}, 10)["precision"], .1)
        self.assertEqual(metrics([], {}, 10)["ndcg"], 0)
        self.assertEqual(metrics(["a"], {"a": 0}, 10)["mrr"], 0)

    def test_reciprocal_rank(self):
        self.assertEqual(metrics(["b", "a"], {"a": 1, "b": 0}, 2)["mrr"], .5)


if __name__ == "__main__":
    unittest.main()
