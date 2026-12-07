// Realistic US college-student display-name pool (Reno / UNR campus diversity).
// Plain ES module with zero runtime dependencies (shared by server, client onboarding, devserver, and crowd labels).
//
// Design invariants (verified exhaustively in server/core/names.test.js):
// - Every generated name is "First Last", plain ASCII letters, <= 18 chars (strictly <= NAME_MAX = 20 with room for suffixing).
// - Women's and men's first-name pools are strictly disjoint so every body gender ('f' | 'm') gets a matching name.
// - Cohorts reflect Northern Nevada / US campus diversity (Anglo, Latino, East/Southeast/South Asian American, Black,
//   Middle Eastern / North African / Turkish, Pacific Islander, Native American) with culturally natural pairings.
// - Zero story NPC bare names, zero real UNR staff / leadership / building namesakes, zero celebrities,
//   zero blocked/profane words, and zero ambient-voice errors across every producible pair.

export const STUDENT_COHORTS = Object.freeze([
  Object.freeze({
    id: 'anglo',
    weight: 34,
    women: Object.freeze([
      'Hannah', 'Claire', 'Lauren', 'Megan', 'Rachel', 'Emily', 'Natalie', 'Audrey',
      'Chloe', 'Paige', 'Brooke', 'Hailey', 'Abigail', 'Madison', 'Kaitlyn', 'Allison',
      'Sydney', 'Holly', 'Anna', 'Julia', 'Lily', 'Nora', 'Sadie', 'Lydia',
      'Kelsey', 'Talia', 'Erin', 'Cora',
    ]),
    men: Object.freeze([
      'Ethan', 'Nathan', 'Caleb', 'Lucas', 'Owen', 'Liam', 'Connor', 'Gavin',
      'Evan', 'Logan', 'Cole', 'Dylan', 'Tyler', 'Mason', 'Nolan', 'Wyatt',
      'Austin', 'Trevor', 'Tanner', 'Isaac', 'Grant', 'Chase', 'Bryce', 'Derek',
      'Miles', 'Joel', 'Luke', 'Brett',
    ]),
    last: Object.freeze([
      'Bennett', 'Miller', 'Foster', 'Parker', 'Turner', 'Cooper', 'Baxter', 'Benson',
      'Stewart', 'Morris', 'Rogers', 'Reed', 'Cook', 'Morgan', 'Bell', 'Murphy',
      'Dalton', 'Sullivan', 'Wallace', 'Powell', 'Long', 'Hughes', 'Myers', 'Hayes',
      'Barnes', 'Fletcher', 'Walsh', 'Barker', 'Keller', 'Snyder', 'Spencer', 'Bishop',
      'Tucker', 'Jensen', 'Larson', 'Hansen',
    ]),
  }),
  Object.freeze({
    id: 'latino',
    weight: 26,
    women: Object.freeze([
      'Sofia', 'Camila', 'Elena', 'Valeria', 'Gabriela', 'Daniela', 'Andrea', 'Natalia',
      'Ariana', 'Luciana', 'Carmen', 'Marisol', 'Adriana', 'Bianca', 'Paloma', 'Raquel',
      'Karina', 'Vanessa', 'Isabela', 'Lorena',
    ]),
    men: Object.freeze([
      'Diego', 'Mateo', 'Gabriel', 'Javier', 'Miguel', 'Luis', 'Andres', 'Rafael',
      'Emilio', 'Armando', 'Tomas', 'Marco', 'Ivan', 'Adrian', 'Victor', 'Alonso',
      'Ruben', 'Arturo', 'Julian', 'Esteban',
    ]),
    last: Object.freeze([
      'Ramirez', 'Morales', 'Castillo', 'Delgado', 'Mendoza', 'Navarro', 'Chavez', 'Ortega',
      'Vargas', 'Herrera', 'Romero', 'Soto', 'Ortiz', 'Flores', 'Rios', 'Medina',
      'Vega', 'Aguilar', 'Salazar', 'Rojas', 'Ibarra', 'Cruz', 'Reyes', 'Ramos',
      'Perez', 'Torres', 'Sanchez', 'Ruiz', 'Silva', 'Alvarez',
    ]),
  }),
  Object.freeze({
    id: 'east_asian',
    weight: 9,
    women: Object.freeze([
      'Hannah', 'Audrey', 'Claire', 'Emily', 'Natalie', 'Rachel', 'Lydia', 'Mei',
      'Yuki', 'Hana', 'Minji', 'Jiyeon', 'Keiko', 'Naomi', 'Mina', 'Sora',
    ]),
    men: Object.freeze([
      'Kevin', 'Ryan', 'Ethan', 'Nathan', 'Lucas', 'Brandon', 'Eric', 'Aaron',
      'Haruto', 'Minho', 'Hiro', 'Ren', 'Junho', 'Daiki', 'Toby', 'Alan',
    ]),
    last: Object.freeze([
      'Kim', 'Park', 'Chen', 'Lin', 'Wu', 'Wong', 'Huang', 'Chang',
      'Choi', 'Cho', 'Jung', 'Kang', 'Sato', 'Tanaka', 'Suzuki', 'Ito',
      'Kwon', 'Yoon', 'Lim', 'Hsu',
    ]),
  }),
  Object.freeze({
    id: 'southeast_asian',
    weight: 5,
    women: Object.freeze([
      'Linh', 'Camille', 'Marissa', 'Thao', 'Mai', 'Trang', 'Clarissa', 'Celine',
      'Bea', 'Vy', 'Janine', 'Katrina',
    ]),
    men: Object.freeze([
      'Minh', 'Tuan', 'Huy', 'Khoa', 'Nam', 'Arvin', 'Enzo', 'Rico',
      'Dante', 'Nico', 'Gabe', 'Vince',
    ]),
    last: Object.freeze([
      'Nguyen', 'Tran', 'Pham', 'Hoang', 'Le', 'Vo', 'Bui', 'Dang',
      'Santos', 'Reyes', 'Bautista', 'Aquino', 'Soriano', 'Ocampo', 'Mercado', 'Pascual',
    ]),
  }),
  Object.freeze({
    id: 'south_asian',
    weight: 5,
    women: Object.freeze([
      'Priya', 'Ananya', 'Kavya', 'Meera', 'Rhea', 'Nisha', 'Diya', 'Shreya',
      'Aanya', 'Sonia', 'Tara', 'Divya',
    ]),
    men: Object.freeze([
      'Rohan', 'Arjun', 'Vikram', 'Nikhil', 'Sameer', 'Pranav', 'Rishi', 'Aarav',
      'Karan', 'Kabir', 'Varun', 'Anish',
    ]),
    last: Object.freeze([
      'Patel', 'Mehta', 'Shah', 'Nair', 'Verma', 'Gupta', 'Reddy', 'Desai',
      'Joshi', 'Bhatia', 'Bansal', 'Kulkarni', 'Menon', 'Rao', 'Iyer', 'Bose',
    ]),
  }),
  Object.freeze({
    id: 'black',
    weight: 10,
    women: Object.freeze([
      'Maya', 'Amara', 'Nia', 'Kayla', 'Brianna', 'Jasmine', 'Simone', 'Kendra',
      'Imani', 'Naomi', 'Monique', 'Janelle', 'Jade', 'Alicia', 'Zoe', 'Brielle',
    ]),
    men: Object.freeze([
      'Andre', 'Malik', 'Darius', 'Isaiah', 'Jamal', 'Xavier', 'Quentin', 'Terrell',
      'Jalen', 'Corey', 'Kendrick', 'Darnell', 'Cedric', 'Lamont', 'Micah', 'Bryson',
    ]),
    last: Object.freeze([
      'Robinson', 'Brooks', 'Jenkins', 'Coleman', 'Howard', 'Foster', 'Simmons', 'Griffin',
      'Hayes', 'Barnes', 'Wallace', 'Powell', 'Perry', 'Hughes', 'Myers', 'Bennett',
      'Reed', 'Bell', 'Ward', 'Cooper', 'Bailey', 'Turner', 'Gaines', 'Dixon',
    ]),
  }),
  Object.freeze({
    id: 'mena',
    weight: 5,
    women: Object.freeze([
      'Layla', 'Yasmin', 'Farah', 'Leila', 'Amina', 'Zahra', 'Samira', 'Dalia',
      'Soraya', 'Aylin', 'Selin', 'Defne',
    ]),
    men: Object.freeze([
      'Omar', 'Tariq', 'Amir', 'Karim', 'Sami', 'Zaid', 'Rami', 'Bilal',
      'Hassan', 'Kerem', 'Eren', 'Faris',
    ]),
    last: Object.freeze([
      'Haddad', 'Mansour', 'Nasser', 'Khoury', 'Darwish', 'Saleh', 'Abbas', 'Rahman',
      'Awad', 'Arslan', 'Celik', 'Yildiz', 'Turan', 'Karimi', 'Sabri', 'Najjar',
    ]),
  }),
  Object.freeze({
    id: 'pacific_islander',
    weight: 3,
    women: Object.freeze([
      'Leilani', 'Malia', 'Kaia', 'Kalani', 'Alana', 'Tiana', 'Mahina', 'Lani',
      'Noelani', 'Sina', 'Nalani', 'Mele',
    ]),
    men: Object.freeze([
      'Kai', 'Keoni', 'Makaio', 'Koa', 'Manu', 'Ikaika', 'Tavita', 'Kaleo',
      'Tane', 'Sione', 'Kainoa', 'Pono',
    ]),
    last: Object.freeze([
      'Akana', 'Kealoha', 'Kahale', 'Mahoe', 'Palea', 'Tui', 'Kalama', 'Lono',
      'Malo', 'Fale', 'Kama', 'Keahi',
    ]),
  }),
  Object.freeze({
    id: 'native',
    weight: 3,
    women: Object.freeze([
      'Kaya', 'Aiyana', 'Halona', 'Winona', 'Ayita', 'Nayeli', 'Shayla', 'Kiona',
      'Cheyenne', 'Yaretzi', 'Kateri', 'Nizhoni',
    ]),
    men: Object.freeze([
      'Talon', 'Bodie', 'Chayton', 'Tahoma', 'Koda', 'Takoda', 'Micah', 'Nolan',
      'Dante', 'Kael', 'Jace', 'Kele',
    ]),
    last: Object.freeze([
      'Begay', 'Yazzie', 'Tsosie', 'Nez', 'Benally', 'Chee', 'Platero', 'Atcitty',
      'Abeita', 'Pino', 'Tso', 'Sampson',
    ]),
  }),
]);

// Curated onboarding starter pools (36 women + 36 men = 72) spanning all cohorts, matching the Women / Men tabs.
// Every entry is a valid (First, Last) cohort pair.
export const STARTER_NAMES_WOMEN = Object.freeze([
  'Maya Robinson', 'Hannah Kim', 'Sofia Morales', 'Claire Foster', 'Priya Patel', 'Layla Haddad',
  'Leilani Akana', 'Kaya Begay', 'Elena Vargas', 'Linh Nguyen', 'Amara Jenkins', 'Lauren Bennett',
  'Camila Ortega', 'Audrey Park', 'Ananya Shah', 'Yasmin Nasser', 'Malia Kahale', 'Aiyana Tsosie',
  'Natalie Parker', 'Valeria Mendoza', 'Mei Chen', 'Jasmine Coleman', 'Aylin Arslan', 'Emily Turner',
  'Daniela Castillo', 'Camille Santos', 'Kavya Verma', 'Nia Howard', 'Rachel Cooper', 'Gabriela Navarro',
  'Hana Sato', 'Simone Hayes', 'Farah Khoury', 'Kaia Kealoha', 'Halona Yazzie', 'Chloe Baxter',
]);

export const STARTER_NAMES_MEN = Object.freeze([
  'Diego Ramirez', 'Ethan Parker', 'Rohan Mehta', 'Malik Brooks', 'Omar Mansour', 'Keoni Kealoha',
  'Talon Yazzie', 'Mateo Castillo', 'Ryan Chen', 'Lucas Bennett', 'Darius Coleman', 'Tariq Khoury',
  'Minh Nguyen', 'Arjun Nair', 'Kai Mahoe', 'Bodie Nez', 'Gabriel Morales', 'Owen Foster',
  'Kevin Park', 'Isaiah Bennett', 'Kerem Yildiz', 'Javier Herrera', 'Tuan Pham', 'Vikram Gupta',
  'Jalen Griffin', 'Connor Reed', 'Andres Delgado', 'Haruto Tanaka', 'Amir Darwish', 'Makaio Palea',
  'Chayton Tsosie', 'Nolan Hayes', 'Rafael Romero', 'Arvin Santos', 'Nikhil Desai', 'Andre Wallace',
]);

export const STARTER_NAMES = Object.freeze([
  ...STARTER_NAMES_WOMEN,
  ...STARTER_NAMES_MEN,
]);

// Exact "First Last" pairs excluded from generation because they match well-known public figures,
// pro athletes, entertainers, or prominent film/stage titles.
export const BLOCKED_STUDENT_PAIRS = Object.freeze(new Set([
  'Abigail Spencer', 'Alan Chang', 'Allison Miller', 'Andre Reed', 'Andre Ward', 'Andres Torres',
  'Arjun Reddy', 'Armando Mendoza', 'Audrey Dalton', 'Austin Barnes', 'Brianna Turner', 'Bryce Miller',
  'Chloe Bennett', 'Cole Bennett', 'Cole Tucker', 'Connor Murphy', 'Corey Coleman', 'Corey Perry',
  'Daniela Vega', 'Darius Robinson', 'Diego Sanchez', 'Dylan Walsh', 'Emily Chang', 'Emily Cooper',
  'Erin Murphy', 'Evan Hansen', 'Evan Turner', 'Gabriel Soto', 'Imani Perry', 'Isaac Hayes',
  'Isaiah Simmons', 'Jalen Brooks', 'Javier Morales', 'Joel Miller', 'Julia Morgan', 'Julian Alvarez',
  'Kelsey Cook', 'Kevin Wu', 'Lauren Miller', 'Liam Cooper', 'Liam Miller', 'Logan Miller',
  'Luis Castillo', 'Luis Ortiz', 'Luis Rojas', 'Luke Hughes', 'Malik Jenkins', 'Malik Turner',
  'Marco Silva', 'Mason Miller', 'Meera Nair', 'Miguel Rios', 'Miguel Rojas', 'Miguel Vargas',
  'Minh Le', 'Minho Choi', 'Monique Coleman', 'Natalia Reyes', 'Nathan Chen', 'Nico Santos',
  'Owen Cooper', 'Rachel Keller', 'Ruben Aguilar', 'Sofia Reyes', 'Tyler Myers', 'Victor Cruz',
  'Victor Ortiz', 'Victor Reyes', 'Zoe Bell', 'Zoe Perry',
]));

// Deduplicated master lists & fast O(1) lookup structures built once at module load.
const womenFirstSet = new Set();
const menFirstSet = new Set();
const lastSet = new Set();
const cohortPairs = new Map(); // `${first} ${last}` -> 'f' | 'm'
let minLen = Infinity;
let maxLen = 0;
let totalWeight = 0;

for (const c of STUDENT_COHORTS) {
  totalWeight += c.weight;
  for (const w of c.women) womenFirstSet.add(w);
  for (const m of c.men) menFirstSet.add(m);
  for (const l of c.last) lastSet.add(l);
  for (const l of c.last) {
    for (const w of c.women) {
      const full = `${w} ${l}`;
      if (BLOCKED_STUDENT_PAIRS.has(full)) continue;
      cohortPairs.set(full, 'f');
      if (full.length < minLen) minLen = full.length;
      if (full.length > maxLen) maxLen = full.length;
    }
    for (const m of c.men) {
      const full = `${m} ${l}`;
      if (BLOCKED_STUDENT_PAIRS.has(full)) continue;
      cohortPairs.set(full, 'm');
      if (full.length < minLen) minLen = full.length;
      if (full.length > maxLen) maxLen = full.length;
    }
  }
}

export const STUDENT_FIRST_WOMEN = Object.freeze([...womenFirstSet]);
export const STUDENT_FIRST_MEN = Object.freeze([...menFirstSet]);
export const STUDENT_LAST_NAMES = Object.freeze([...lastSet]);
export const STUDENT_NAME_MIN = minLen;
export const STUDENT_NAME_MAX = maxLen;

function clampUnit(rand) {
  const r = Number(rand());
  if (!Number.isFinite(r) || r <= 0) return 0;
  return r >= 1 ? 0.999999999 : r;
}

function pickFrom(arr, rand) {
  return arr[Math.floor(clampUnit(rand) * arr.length)];
}

function pickCohort(rand) {
  let target = clampUnit(rand) * totalWeight;
  for (let i = 0; i < STUDENT_COHORTS.length; i++) {
    target -= STUDENT_COHORTS[i].weight;
    if (target < 0) return STUDENT_COHORTS[i];
  }
  return STUDENT_COHORTS[STUDENT_COHORTS.length - 1];
}

/** Generate a realistic US college-student "First Last" name, optionally gender-matched ('f' | 'm'). */
export function studentName(rand = Math.random, gender = null) {
  const g = gender === 'f' || gender === 'm' ? gender : (clampUnit(rand) < 0.5 ? 'f' : 'm');
  for (let tries = 0; tries < 24; tries++) {
    const c = pickCohort(rand);
    const first = pickFrom(g === 'f' ? c.women : c.men, rand);
    const last = pickFrom(c.last, rand);
    const full = `${first} ${last}`;
    if (!BLOCKED_STUDENT_PAIRS.has(full)) return full;
  }
  const c = STUDENT_COHORTS[0];
  const firsts = g === 'f' ? c.women : c.men;
  for (const first of firsts) {
    for (const last of c.last) {
      const full = `${first} ${last}`;
      if (!BLOCKED_STUDENT_PAIRS.has(full)) return full;
    }
  }
  return g === 'f' ? STARTER_NAMES_WOMEN[0] : STARTER_NAMES_MEN[0];
}

/** True iff `name` is an exact "First Last" pair from the student name pool. */
export function isStudentPoolName(name) {
  return typeof name === 'string' && cohortPairs.has(name);
}

/** Return 'f' | 'm' if `name` is a student pool name (or starts with a pool first name), else null. */
export function studentNameGender(name) {
  if (typeof name !== 'string') return null;
  const exact = cohortPairs.get(name);
  if (exact) return exact;
  const first = name.trim().split(/\s+/)[0];
  if (womenFirstSet.has(first)) return 'f';
  if (menFirstSet.has(first)) return 'm';
  return null;
}

/** Iterate every unique "First Last" pair in the pool (optionally filtered to 'f' or 'm'). */
export function* allStudentNames(gender = null) {
  const g = gender === 'f' || gender === 'm' ? gender : null;
  for (const [name, ng] of cohortPairs) {
    if (!g || ng === g) yield name;
  }
}
