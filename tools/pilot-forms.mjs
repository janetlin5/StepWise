// Offline assessment specification. Never bundle with the learner-facing app.
// Each form contains matched constructs; empirical equivalence is not established.
const equation = (prompt,answer) => ({prompt,answer});
const applied = (prompt,model,answer) => ({prompt,model,answer});
export const forms = {
  A: {
    equations:[equation('x + 7 = 19',12),equation('x - 8 = 5',13),equation('3x = 24',8),equation('x / 4 = 6',24),equation('2x + 5 = 19',7),equation('3x - 4 = 17',7)],
    applied:[applied('A book and a $5 notebook cost $18 in total. Let x be the book price in dollars. Write an equation and find x.','x + 5 = 18',13),
      applied('Three identical tickets and a $4 fee cost $25 in total. Let x be one ticket price in dollars. Write an equation and find x.','3x + 4 = 25',7)]
  },
  B: {
    equations:[equation('x + 6 = 17',11),equation('x - 7 = 8',15),equation('4x = 28',7),equation('x / 3 = 8',24),equation('3x + 4 = 22',6),equation('2x - 5 = 13',9)],
    applied:[applied('A game and a $6 case cost $20 in total. Let x be the game price in dollars. Write an equation and find x.','x + 6 = 20',14),
      applied('Four identical passes and a $3 fee cost $31 in total. Let x be one pass price in dollars. Write an equation and find x.','4x + 3 = 31',7)]
  },
  C: {
    equations:[equation('x + 8 = 21',13),equation('x - 6 = 9',15),equation('5x = 30',6),equation('x / 5 = 4',20),equation('4x + 3 = 23',5),equation('3x - 5 = 19',8)],
    applied:[applied('A puzzle and a $4 bag cost $19 in total. Let x be the puzzle price in dollars. Write an equation and find x.','x + 4 = 19',15),
      applied('Two identical kits and a $5 fee cost $23 in total. Let x be one kit price in dollars. Write an equation and find x.','2x + 5 = 23',9)]
  }
};
