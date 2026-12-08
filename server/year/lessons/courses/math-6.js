// Course math-6 "MATH 330 · Linear Algebra & Vector Spaces" (Mathematics, College of Science).
// Four interactive lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#16324f';
const DARK = '#0f2236';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

const pin = (x, y) => ({ tag: 'circle', cx: x, cy: y, r: 9, fill: PANEL, stroke: AMBER, strokeWidth: 2 });

export default Object.freeze([
  {
    courseId: 'math-6',
    session: 1,
    title: 'Vector Spaces, Span, Linear Independence & Basis',
    skill: 'Test subspace axioms, determine whether a vector set forms a basis, and express vectors as linear combinations in a non-standard basis.',
    brief: 'A subspace of R^n is a non-empty subset containing the zero vector and closed under vector addition and scalar multiplication. The span of a set of vectors collects all of their linear combinations, while linear independence guarantees no vector in the set is redundant. A basis is a linearly independent set that spans the space: every vector in the space has a unique coordinate representation in that basis, and the number of basis vectors defines the space dimension.',
    source: 'Beezer, A First Course in Linear Algebra (open text, Ch. V & B); Strang, MIT OCW 18.06 Linear Algebra (Lectures 9-10).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which subset of R^2 is a valid vector subspace?',
        choices: [
          'The shifted line { (x, y) : y = 3x + 1 }',
          'The first quadrant { (x, y) : x >= 0 and y >= 0 }',
          'The line through the origin { (x, y) : y = 3x }',
          'The unit circle { (x, y) : x^2 + y^2 = 1 }',
        ],
        answer: 2,
        hint: 'Check all three subspace rules: contains (0, 0), closed under adding two vectors, and closed under multiplying by negative or positive scalars.',
        explanation: 'The line y = 3x contains (0, 0), and any sum or scalar multiple of points on y = 3x stays on y = 3x. The shifted line and unit circle miss (0, 0), and the first quadrant fails closure under multiplying by -1.',
      },
      {
        type: 'sort',
        prompt: 'Sort each collection of vectors in R^3 by whether it forms a Basis for R^3 or fails (either linearly dependent or fails to span R^3).',
        buckets: [
          { id: 'basis', label: 'Valid basis for R^3' },
          { id: 'not', label: 'Dependent or fails to span R^3' },
        ],
        items: [
          { id: 'std', text: '{ (1, 0, 0), (0, 1, 0), (0, 0, 1) }', bucket: 'basis' },
          { id: 'tri', text: '{ (1, 0, 0), (1, 1, 0), (1, 1, 1) }', bucket: 'basis' },
          { id: 'orth', text: '{ (1, 1, 0), (1, -1, 0), (0, 0, 2) }', bucket: 'basis' },
          { id: 'two', text: '{ (1, 0, 0), (0, 1, 0) } (only 2 vectors)', bucket: 'not' },
          { id: 'four', text: '{ (1, 0, 0), (0, 1, 0), (0, 0, 1), (2, 3, 4) } (4 vectors)', bucket: 'not' },
          { id: 'copl', text: '{ (1, 0, 0), (0, 1, 0), (2, 3, 0) } (all z = 0)', bucket: 'not' },
        ],
        hint: 'A basis for R^3 must contain exactly 3 vectors that do not lie in a common plane.',
        explanation: 'In 3-dimensional space R^3, fewer than 3 vectors cannot span the space and more than 3 must be linearly dependent. The three coplanar vectors with z = 0 span only the xy-plane, whereas the other three triples have 3 independent directions.',
      },
      {
        type: 'sim',
        prompt: 'The vectors b1 = (2, 1) and b2 = (1, 3) form a basis of R^2. Find the unique basis coordinates (c1, c2) so the linear combination c1*b1 + c2*b2 equals the target vector v = (7, 11).',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'vx', label: 'Result x-component (2c1 + c2)', bias: 0, weights: { c1: 2, c2: 1 }, decimals: 0 },
            { id: 'vy', label: 'Result y-component (c1 + 3c2)', bias: 0, weights: { c1: 1, c2: 3 }, decimals: 0 },
          ],
        },
        goalText: 'Produce the exact target vector (x = 7, y = 11).',
        controls: [
          { id: 'c1', label: 'Coordinate c1 on b1 = (2, 1)', min: -3, max: 6, step: 1, initial: 1 },
          { id: 'c2', label: 'Coordinate c2 on b2 = (1, 3)', min: -3, max: 6, step: 1, initial: 1 },
        ],
        check: { vx: { min: 7, max: 7 }, vy: { min: 11, max: 11 } },
        solution: { c1: 2, c2: 3 },
        hint: 'Solve 2c1 + c2 = 7 and c1 + 3c2 = 11 together; try integer values where c2 is slightly larger than c1.',
        explanation: 'Substituting c1 = 2 and c2 = 3 gives 2(2, 1) + 3(1, 3) = (4 + 3, 2 + 9) = (7, 11). Because b1 and b2 are linearly independent and span R^2, no other pair (c1, c2) can yield (7, 11).',
      },
    ],
  },
  {
    courseId: 'math-6',
    session: 2,
    title: 'Row Reduction, Rank & the Rank-Nullity Theorem',
    skill: 'Identify pivot and free columns in RREF, relate rank to column space dimension, and apply the Rank-Nullity Theorem to rectangular matrices.',
    brief: 'Row reduction transforms any m x n matrix A into Reduced Row Echelon Form (RREF) without changing its row space or null space. The number of pivot columns is rank(A), which equals the dimension of the column space Col(A). Every non-pivot column corresponds to a free variable in Ax = 0, so the dimension of the null space—nullity(A)—equals the number of free columns. Together they obey the Rank-Nullity Theorem: rank(A) + nullity(A) = n, the number of columns.',
    source: 'Beezer, A First Course in Linear Algebra (Sections RREF, R, N); Strang, MIT OCW 18.06 Linear Algebra (Lectures 7-10).',
    steps: [
      {
        type: 'quiz',
        prompt: 'A 4 x 7 matrix A has rank 3 after row reduction. What is the dimension of its null space, nullity(A)?',
        choices: ['1', '3', '4', '7'],
        answer: 2,
        hint: 'Apply Rank-Nullity: rank(A) + nullity(A) equals the number of columns (variables), not the number of rows.',
        explanation: 'A 4 x 7 matrix maps R^7 to R^4, so it has n = 7 columns. With 3 pivot columns, the remaining 7 - 3 = 4 columns are free variables, making nullity(A) = dim(Null A) = 4.',
      },
      {
        type: 'diagram',
        prompt: 'This 3 x 5 matrix has been reduced to RREF. Label the four marked features connecting its pivots and free columns to its subspaces.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 20, text: '3 x 5 Matrix in RREF (Rank 2, Nullity 3)', fill: MUTED, fontSize: 11, textAnchor: 'middle' },
            // Matrix frame
            { tag: 'rect', x: 26, y: 42, width: 182, height: 96, rx: 6, fill: DARK, stroke: MUTED, strokeWidth: 1.5 },
            // Pivot column highlights (col 1 & col 3)
            { tag: 'rect', x: 38, y: 48, width: 26, height: 84, rx: 3, fill: PANEL, stroke: CYAN, strokeWidth: 1.5 },
            { tag: 'rect', x: 106, y: 48, width: 26, height: 84, rx: 3, fill: PANEL, stroke: CYAN, strokeWidth: 1.5 },
            // Free column group highlight (col 4 & col 5)
            { tag: 'rect', x: 138, y: 48, width: 62, height: 84, rx: 3, fill: '#1e293b', stroke: ROSE, strokeWidth: 1.5, strokeDasharray: '4,3' },
            // Row 1 entries
            { tag: 'text', x: 51, y: 70, text: '1', fill: CYAN, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 85, y: 70, text: '2', fill: ROSE, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 119, y: 70, text: '0', fill: CYAN, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 153, y: 70, text: '-1', fill: ROSE, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 185, y: 70, text: '4', fill: ROSE, fontSize: 13, textAnchor: 'middle' },
            // Row 2 entries
            { tag: 'text', x: 51, y: 96, text: '0', fill: CYAN, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 85, y: 96, text: '0', fill: ROSE, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 119, y: 96, text: '1', fill: CYAN, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 153, y: 96, text: '3', fill: ROSE, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 185, y: 96, text: '-2', fill: ROSE, fontSize: 13, textAnchor: 'middle' },
            // Row 3 entries
            { tag: 'text', x: 51, y: 122, text: '0', fill: MUTED, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 85, y: 122, text: '0', fill: MUTED, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 119, y: 122, text: '0', fill: MUTED, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 153, y: 122, text: '0', fill: MUTED, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 185, y: 122, text: '0', fill: MUTED, fontSize: 13, textAnchor: 'middle' },
            // Right-side summary boxes
            { tag: 'rect', x: 234, y: 54, width: 108, height: 42, rx: 6, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 288, y: 80, text: 'Col(A): dim 2', fill: CYAN, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'rect', x: 234, y: 118, width: 108, height: 42, rx: 6, fill: DARK, stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 288, y: 144, text: 'Null(A): dim 3', fill: ROSE, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // Leader lines for bottom pins
            { tag: 'line', x1: 51, y1: 138, x2: 51, y2: 164, stroke: CYAN, strokeWidth: 2 },
            { tag: 'line', x1: 169, y1: 138, x2: 169, y2: 164, stroke: ROSE, strokeWidth: 2 },
            pin(51, 174),
            pin(169, 174),
            pin(288, 42),
            pin(288, 184),
          ],
        },
        hotspots: [
          { id: 'piv', x: 51, y: 174, label: 'Pivot column (leading 1 determines rank)' },
          { id: 'free', x: 169, y: 174, label: 'Free-variable columns (no leading 1)' },
          { id: 'colsp', x: 288, y: 42, label: 'Column space dimension = rank(A)' },
          { id: 'nullsp', x: 288, y: 184, label: 'Null space dimension = nullity(A)' },
        ],
        distractors: ['Square determinant scalar', 'Orthogonal projection residual'],
        hint: 'Match the cyan-highlighted leading-1 column, the dashed pink non-pivot columns, and the two subspace dimension cards on the right.',
        explanation: 'Columns 1 and 3 hold the two pivots, so rank(A) = dim(Col A) = 2. Columns 2, 4, and 5 have no pivots and correspond to 3 free variables, giving nullity(A) = dim(Null A) = 3, with 2 + 3 = 5 columns.',
      },
      {
        type: 'sim',
        prompt: 'A 5 x 6 matrix A (m = 5 rows, n = 6 columns) has a 2-dimensional left null space (dim N(A^T) = m - rank = 2). Set rank(A) and nullity(A) to satisfy both the left-nullity constraint and Rank-Nullity (rank + nullity = 6).',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'colCheck', label: 'Rank + Nullity (must equal n = 6)', bias: 0, weights: { rank: 1, nullity: 1 }, decimals: 0, gaugeMax: 8 },
            { id: 'leftNull', label: 'Left Null Space Dim (5 - rank)', bias: 5, weights: { rank: -1 }, decimals: 0, gaugeMax: 5 },
          ],
        },
        goalText: 'Make Rank + Nullity = 6 and Left Null Space Dim = 2.',
        controls: [
          { id: 'rank', label: 'Rank (pivot columns)', min: 0, max: 5, step: 1, initial: 1 },
          { id: 'nullity', label: 'Nullity (free columns)', min: 0, max: 6, step: 1, initial: 2 },
        ],
        check: { colCheck: { min: 6, max: 6 }, leftNull: { min: 2, max: 2 } },
        solution: { rank: 3, nullity: 3 },
        hint: 'Use 5 - rank = 2 to determine rank first, then choose nullity so rank + nullity = 6.',
        explanation: 'Since m = 5 and dim N(A^T) = 5 - rank = 2, the matrix must have rank = 3. By Rank-Nullity on n = 6 columns, nullity = 6 - 3 = 3.',
      },
    ],
  },
  {
    courseId: 'math-6',
    session: 3,
    title: 'Linear Transformations, Dot Products & Orthogonal Projections',
    skill: 'Test linearity of vector maps, verify orthogonality via dot products, and compute orthogonal projections onto a subspace.',
    brief: 'A map T between vector spaces is linear if it preserves addition and scalar multiplication: T(u + v) = T(u) + T(v) and T(cv) = cT(v), which forces T(0) = 0. Its kernel holds vectors sent to 0 and its range collects all outputs. Two vectors are orthogonal when their dot product u . v = 0. Projecting a vector b onto the line spanned by a finds the closest point p = ((a . b) / (a . a)) a on that line, leaving a residual e = b - p strictly perpendicular to a.',
    source: 'Strang, MIT OCW 18.06 Linear Algebra (Lectures 14-15, Orthogonality & Projections); Beezer, A First Course in Linear Algebra (Ch. LT & O).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This sketch projects a vector b onto a 1-dimensional subspace line L through the origin O. Label the four marked elements.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 20, text: 'Orthogonal Projection onto Line L', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Subspace line L along (4, -1) through O(60, 174) and P(220, 134)
            { tag: 'line', x1: 32, y1: 181, x2: 324, y2: 108, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'text', x: 332, y: 102, text: 'L', fill: MUTED, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            // Origin dot
            { tag: 'circle', cx: 60, cy: 174, r: 3.5, fill: INK },
            { tag: 'text', x: 46, y: 188, text: 'O', fill: INK, fontSize: 11, textAnchor: 'middle' },
            // Projection vector p from (60,174) to (220,134)
            { tag: 'line', x1: 60, y1: 174, x2: 214, y2: 135.5, stroke: MINT, strokeWidth: 3 },
            { tag: 'polygon', points: '212,130 220,134 214,141', fill: MINT },
            // Original vector b from (60,174) to (198,46)
            { tag: 'line', x1: 60, y1: 174, x2: 193, y2: 50.5, stroke: CYAN, strokeWidth: 3 },
            { tag: 'polygon', points: '188,48 198,46 196,56', fill: CYAN },
            // Orthogonal residual e = b - p from (220,134) to (198,46)
            { tag: 'line', x1: 220, y1: 134, x2: 198, y2: 46, stroke: ROSE, strokeWidth: 2, strokeDasharray: '5,3' },
            // Right angle square at (220, 134): (-12, 3) and (-3, -12)
            { tag: 'polyline', points: '208,137 205,125 217,122', fill: 'none', stroke: AMBER, strokeWidth: 2 },
            // Leader line from right-angle corner to pin
            { tag: 'line', x1: 222, y1: 136, x2: 242, y2: 152, stroke: AMBER, strokeWidth: 1.5, strokeDasharray: '3,2' },
            pin(118, 102),
            pin(142, 160),
            pin(214, 84),
            pin(250, 160),
          ],
        },
        hotspots: [
          { id: 'vecB', x: 118, y: 102, label: 'Target vector b being projected' },
          { id: 'vecP', x: 142, y: 160, label: 'Projection p lying along subspace L' },
          { id: 'vecE', x: 214, y: 84, label: 'Error vector e = b - p' },
          { id: 'ortho', x: 250, y: 160, label: 'Orthogonality angle (a . e = 0)' },
        ],
        distractors: ['Zero vector in kernel', 'Non-linear shift intercept'],
        hint: 'Follow the cyan rising vector, its green shadow along line L, the dashed pink vertical drop connecting their tips, and the amber 90-degree square.',
        explanation: 'The projection p is the unique point on line L closest to b. Minimizing distance forces the error vector e = b - p to meet L at a 90-degree angle, meaning a . (b - p) = 0.',
      },
      {
        type: 'quiz',
        prompt: 'What is the orthogonal projection p of b = (4, 2) onto the line spanned by a = (1, 1)?',
        choices: ['(2, 2)', '(3, 3)', '(4, 4)', '(1, 2)'],
        answer: 1,
        hint: 'Compute the scalar factor (a . b) / (a . a) and multiply it by the vector a = (1, 1).',
        explanation: 'Here a . b = 1(4) + 1(2) = 6 and a . a = 1^2 + 1^2 = 2, so p = (6/2)(1, 1) = (3, 3). Check the residual e = b - p = (1, -1): a . e = 1 - 1 = 0, confirming orthogonality.',
      },
      {
        type: 'sort',
        prompt: 'Sort each map T: R^2 -> R^2 by whether it is a valid Linear Transformation or Not a Linear Transformation.',
        buckets: [
          { id: 'lin', label: 'Linear transformation' },
          { id: 'nonlin', label: 'Not a linear transformation' },
        ],
        items: [
          { id: 'rot', text: 'T(x, y) = (-y, x) (90-degree counterclockwise rotation)', bucket: 'lin' },
          { id: 'proj', text: 'T(x, y) = (x, 0) (projection onto the x-axis)', bucket: 'lin' },
          { id: 'scale', text: 'T(x, y) = (2x, -3y) (anisotropic scaling)', bucket: 'lin' },
          { id: 'shift', text: 'T(x, y) = (x + 1, y) (translation by 1 unit)', bucket: 'nonlin' },
          { id: 'sq', text: 'T(x, y) = (x^2, y) (squaring the first coordinate)', bucket: 'nonlin' },
          { id: 'abs', text: 'T(x, y) = (|x|, y) (taking absolute value)', bucket: 'nonlin' },
        ],
        hint: 'A linear map must send (0, 0) to (0, 0) and obey T(c*v) = c*T(v) for every scalar c, including negative scalars.',
        explanation: 'Rotations, coordinate projections, and scalings are pure matrix multiplications obeying additivity and homogeneity. Translations fail T(0) = 0, squaring fails T(2v) = 2T(v), and |x| fails T(-v) = -T(v).',
      },
    ],
  },
  {
    courseId: 'math-6',
    session: 4,
    title: 'Least Squares Regression & Matrix Factorizations',
    skill: 'Derive the normal equations from residual orthogonality, distinguish QR from SVD factorizations, and fit a least-squares line.',
    brief: 'Real datasets produce overdetermined systems Ax = b with more equations than unknowns and no exact solution. Least squares finds x_hat minimizing ||b - Ax||^2 by projecting b onto Col(A), so the residual r = b - A x_hat is perpendicular to every column of A: A^T(b - A x_hat) = 0, giving the normal equations A^T A x_hat = A^T b. Numerically, QR decomposition replaces A^T A with stable orthonormal columns (R x_hat = Q^T b), while SVD (A = U Sigma V^T) reveals singular values for any rectangular matrix and enables low-rank compression.',
    source: 'Strang, MIT OCW 18.06 Linear Algebra (Lectures 16-17 & 29, Least Squares, QR & SVD); Margalit & Rabinoff, Interactive Linear Algebra (Ch. 6).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why does the least-squares solution x_hat to an inconsistent system Ax = b satisfy the normal equations A^T A x_hat = A^T b?',
        choices: [
          'Because A^T is always the matrix inverse of A',
          'Because the residual r = b - A x_hat must be orthogonal to every column of A, forcing A^T r = 0',
          'Because multiplying by A^T guarantees b has all positive entries',
          'Because least squares drops rows of A until the matrix becomes square',
        ],
        answer: 1,
        hint: 'Recall the geometry of orthogonal projection onto Col(A): what must the dot product of each column of A with the residual r equal?',
        explanation: 'The closest vector A x_hat in Col(A) makes the residual r = b - A x_hat orthogonal to every column of A. Writing all those zero dot products as one matrix equation gives A^T(b - A x_hat) = 0, which rearranges to A^T A x_hat = A^T b.',
      },
      {
        type: 'sort',
        prompt: 'Match each factorization property or use case to QR Decomposition or Singular Value Decomposition (SVD).',
        buckets: [
          { id: 'qr', label: 'QR Decomposition (A = QR)' },
          { id: 'svd', label: 'SVD (A = U Sigma V^T)' },
        ],
        items: [
          { id: 'gs', text: 'Constructed via Gram-Schmidt orthogonalization into orthonormal Q and upper-triangular R', bucket: 'qr' },
          { id: 'rsol', text: 'Turns least squares into back-substitution R x_hat = Q^T b without forming A^T A', bucket: 'qr' },
          { id: 'tri', text: 'Factors columns into orthogonal directions and an upper-triangular coordinate table', bucket: 'qr' },
          { id: 'any', text: 'Exists for every m x n matrix, even when rectangular or rank-deficient', bucket: 'svd' },
          { id: 'sig', text: 'Diagonal matrix Sigma lists non-negative singular values in descending order', bucket: 'svd' },
          { id: 'lowr', text: 'Keeping only the top k singular triplets produces the best rank-k approximation', bucket: 'svd' },
        ],
        hint: 'QR pairs an orthonormal basis Q with an upper-triangular R for solving least squares; SVD gives two orthogonal bases U and V plus ordered singular values for compression and pseudoinverses.',
        explanation: 'QR decomposition orthogonalizes the columns of A so least squares reduces to R x_hat = Q^T b with high numerical accuracy. SVD decomposes any matrix into orthogonal input/output directions scaled by singular values, powering PCA and low-rank compression.',
      },
      {
        type: 'sim',
        prompt: 'Fit a least-squares line y = c + m*x to the three points (-1, 1), (0, 2), and (1, 6). Because the x-values sum to 0, the normal-equation orthogonality conditions A^T r = 0 simplify to sum(r_i) = 9 - 3c = 0 and sum(x_i * r_i) = 5 - 2m = 0. Find the optimal intercept c and slope m.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'dot1', label: 'Residual dot [1, 1, 1] (9 - 3c)', bias: 9, weights: { c: -3 }, decimals: 1 },
            { id: 'dotX', label: 'Residual dot [-1, 0, 1] (5 - 2m)', bias: 5, weights: { m: -2 }, decimals: 1 },
          ],
        },
        goalText: 'Drive both normal-equation dot products to 0 so the residual is orthogonal to Col(A).',
        controls: [
          { id: 'c', label: 'Line Intercept (c)', min: 0, max: 6, step: 0.5, initial: 1 },
          { id: 'm', label: 'Line Slope (m)', min: 0, max: 5, step: 0.5, initial: 1 },
        ],
        check: { dot1: { min: 0, max: 0 }, dotX: { min: 0, max: 0 } },
        solution: { c: 3, m: 2.5 },
        hint: 'Solve 9 - 3c = 0 for the intercept c and 5 - 2m = 0 for the slope m independently.',
        explanation: 'Setting c = 3 and m = 2.5 gives the best-fit line y = 3 + 2.5x. Its residuals are (+0.5, -1.0, +0.5), which sum to 0 and have dot product (-1)(0.5) + 0(-1.0) + (1)(0.5) = 0 with the x-column.',
      },
    ],
  },
]);
