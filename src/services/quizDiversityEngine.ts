/**
 * StudyWeb Specialized Multi-Format Quiz Intelligence & Diversity Engine
 *
 * Implements:
 * 1. Four Independent Question-Generation Systems:
 *    - System 1: Multiple Choice Questions (10 cognitive & pedagogical styles)
 *    - System 2: Fill in the Blanks (7 recall & completion styles + smart equivalency & numeric tolerance)
 *    - System 3: Match the Following (8 pairing styles + deranged Column B + 1-to-1 ambiguity checks)
 *    - System 4: True or False (7 statement styles + misconception synthesis + balanced non-alternating truth distribution)
 * 2. Subject-Adaptive Intelligence (Mathematics, Physics, Chemistry, Biology, History, Geography, Computer Science, Language)
 * 3. Question Opening Diversity Engine & Anti-Template Rewriter (eliminates repetitive "Which of the following..." patterns)
 * 4. Bloom's Taxonomy & Difficulty Calibration (Easy / Medium / Hard)
 */

import type {
  DifficultyLevel,
  ExtractedConcept,
  QuizMatchPair,
  QuizQuestionPayload,
  QuizQuestionType,
  SourceUnderstanding
} from './studyGenerationEngine.js';

export type AcademicSubjectDomain =
  | 'mathematics'
  | 'physics'
  | 'chemistry'
  | 'biology'
  | 'history'
  | 'geography'
  | 'computer_science'
  | 'language'
  | 'general';

export type BloomCognitiveLevel =
  | 'Remember'
  | 'Understand'
  | 'Apply'
  | 'Analyze'
  | 'Evaluate';

export type McqQuestionStyle =
  | 'direct_conceptual'
  | 'application'
  | 'scenario'
  | 'cause_effect'
  | 'numerical_calculation'
  | 'analytical'
  | 'comparison'
  | 'experimental_observation'
  | 'error_identification'
  | 'interpretation';

export type FillBlankQuestionStyle =
  | 'definition'
  | 'scientific_terminology'
  | 'formula_completion'
  | 'numerical_completion'
  | 'concept_completion'
  | 'historical_geographical'
  | 'sentence_completion';

export type MatchQuestionStyle =
  | 'term_definition'
  | 'scientist_discovery'
  | 'formula_application'
  | 'cause_effect'
  | 'process_result'
  | 'country_capital'
  | 'structure_function'
  | 'event_date';

export type TrueFalseQuestionStyle =
  | 'direct_factual'
  | 'scientific_understanding'
  | 'conceptual'
  | 'mathematical'
  | 'cause_effect'
  | 'historical_geographical'
  | 'application_observation';

export interface QuestionSlotBlueprint {
  index: number;
  style: string;
  bloomLevel: BloomCognitiveLevel;
  suggestedOpeningHint: string;
  targetTruthValue?: boolean;
}

export interface SubjectAssessmentProfile {
  domain: AcademicSubjectDomain;
  label: string;
  supportsCalculations: boolean;
  supportsFormulas: boolean;
  supportsExperimental: boolean;
  preferredMcqStyles: McqQuestionStyle[];
  preferredFillBlankStyles: FillBlankQuestionStyle[];
  preferredMatchStyles: MatchQuestionStyle[];
  preferredTfStyles: TrueFalseQuestionStyle[];
  subjectSpecificInstructions: string;
}

const SUBJECT_PROFILES: Record<AcademicSubjectDomain, SubjectAssessmentProfile> = {
  mathematics: {
    domain: 'mathematics',
    label: 'Mathematics',
    supportsCalculations: true,
    supportsFormulas: true,
    supportsExperimental: false,
    preferredMcqStyles: [
      'numerical_calculation',
      'application',
      'direct_conceptual',
      'error_identification',
      'analytical',
      'comparison',
      'scenario',
      'cause_effect'
    ],
    preferredFillBlankStyles: [
      'formula_completion',
      'numerical_completion',
      'definition',
      'concept_completion',
      'sentence_completion'
    ],
    preferredMatchStyles: [
      'formula_application',
      'term_definition',
      'process_result',
      'cause_effect'
    ],
    preferredTfStyles: [
      'mathematical',
      'conceptual',
      'cause_effect',
      'application_observation',
      'direct_factual'
    ],
    subjectSpecificInstructions: `MATHEMATICS ASSESSMENT RULES:
- Include genuine step-by-step calculations, algebraic equation solving, geometric/mensuration applications, number patterns, and mathematical reasoning.
- Independently solve every equation and verify the numerical result before setting options and correctAnswer.
- Include realistic error-identification questions (e.g. confusing perimeter with area, sign errors in discriminant b^2 - 4ac, or order-of-operations mistakes).`
  },
  physics: {
    domain: 'physics',
    label: 'Physics',
    supportsCalculations: true,
    supportsFormulas: true,
    supportsExperimental: true,
    preferredMcqStyles: [
      'direct_conceptual',
      'application',
      'scenario',
      'cause_effect',
      'numerical_calculation',
      'experimental_observation',
      'analytical',
      'comparison',
      'error_identification',
      'interpretation'
    ],
    preferredFillBlankStyles: [
      'scientific_terminology',
      'formula_completion',
      'numerical_completion',
      'concept_completion',
      'definition',
      'sentence_completion'
    ],
    preferredMatchStyles: [
      'formula_application',
      'term_definition',
      'cause_effect',
      'scientist_discovery',
      'process_result'
    ],
    preferredTfStyles: [
      'scientific_understanding',
      'cause_effect',
      'conceptual',
      'mathematical',
      'application_observation',
      'direct_factual'
    ],
    subjectSpecificInstructions: `PHYSICS ASSESSMENT RULES:
- Balance physical laws, real-world scenarios, experimental observations, cause-and-effect proportionality (e.g., Ohm's law, Snell's law, kinematics, dynamics, thermodynamics), and numerical problems with SI units.
- Verify every numerical problem step-by-step (check units: m/s, N, J, W, Pa, Hz, Ω, V, A).
- Distractors must reflect authentic physics misconceptions (e.g., confusing mass with weight, velocity with acceleration, series with parallel resistance, or reflection with refraction).`
  },
  chemistry: {
    domain: 'chemistry',
    label: 'Chemistry',
    supportsCalculations: true,
    supportsFormulas: true,
    supportsExperimental: true,
    preferredMcqStyles: [
      'direct_conceptual',
      'experimental_observation',
      'cause_effect',
      'application',
      'comparison',
      'analytical',
      'numerical_calculation',
      'scenario',
      'error_identification'
    ],
    preferredFillBlankStyles: [
      'scientific_terminology',
      'formula_completion',
      'numerical_completion',
      'concept_completion',
      'definition',
      'sentence_completion'
    ],
    preferredMatchStyles: [
      'term_definition',
      'process_result',
      'cause_effect',
      'structure_function',
      'scientist_discovery'
    ],
    preferredTfStyles: [
      'scientific_understanding',
      'conceptual',
      'cause_effect',
      'application_observation',
      'direct_factual',
      'mathematical'
    ],
    subjectSpecificInstructions: `CHEMISTRY ASSESSMENT RULES:
- Test chemical reactions, periodic trends, bonding, stoichiometry, pH/acids-bases, thermochemistry, and laboratory observations (e.g., gas evolution, indicator color changes, precipitate formation).
- Format chemical formulas cleanly (e.g., $\\ce{H2O}$, $\\ce{CO2}$, $\\ce{NaCl}$, $\\text{pH}$).
- Use realistic chemical misconceptions for false statements and distractors (e.g., confusing oxidation with reduction, endothermic with exothermic, or atomic number with mass number).`
  },
  biology: {
    domain: 'biology',
    label: 'Biology',
    supportsCalculations: false,
    supportsFormulas: false,
    supportsExperimental: true,
    preferredMcqStyles: [
      'direct_conceptual',
      'application',
      'scenario',
      'cause_effect',
      'analytical',
      'comparison',
      'experimental_observation',
      'error_identification',
      'interpretation'
    ],
    preferredFillBlankStyles: [
      'scientific_terminology',
      'definition',
      'concept_completion',
      'sentence_completion'
    ],
    preferredMatchStyles: [
      'structure_function',
      'term_definition',
      'process_result',
      'cause_effect',
      'scientist_discovery'
    ],
    preferredTfStyles: [
      'scientific_understanding',
      'conceptual',
      'cause_effect',
      'application_observation',
      'direct_factual'
    ],
    subjectSpecificInstructions: `BIOLOGY ASSESSMENT RULES:
- Focus on physiological mechanisms, cellular structures and functions, biological processes (photosynthesis, cellular respiration, mitosis/meiosis, genetics, ecology), experimental observations (e.g., iodine starch test, oxygen bubble release), and homeostatic cause-and-effect.
- Do NOT force artificial numerical calculations into biological topics unless quantitative genetics or population data is present.`
  },
  history: {
    domain: 'history',
    label: 'History',
    supportsCalculations: false,
    supportsFormulas: false,
    supportsExperimental: false,
    preferredMcqStyles: [
      'cause_effect',
      'direct_conceptual',
      'analytical',
      'comparison',
      'scenario',
      'application',
      'error_identification',
      'interpretation'
    ],
    preferredFillBlankStyles: [
      'historical_geographical',
      'definition',
      'concept_completion',
      'sentence_completion'
    ],
    preferredMatchStyles: [
      'event_date',
      'term_definition',
      'cause_effect',
      'scientist_discovery'
    ],
    preferredTfStyles: [
      'historical_geographical',
      'cause_effect',
      'direct_factual',
      'conceptual'
    ],
    subjectSpecificInstructions: `HISTORY ASSESSMENT RULES:
- Test historical causes and consequences, chronology, primary reforms/treaties, key historical personalities, and comparative analysis of eras or movements.
- Never invent unverified dates or force mathematical calculations into history questions.`
  },
  geography: {
    domain: 'geography',
    label: 'Geography',
    supportsCalculations: false,
    supportsFormulas: false,
    supportsExperimental: false,
    preferredMcqStyles: [
      'direct_conceptual',
      'cause_effect',
      'application',
      'comparison',
      'scenario',
      'analytical',
      'interpretation',
      'error_identification'
    ],
    preferredFillBlankStyles: [
      'historical_geographical',
      'definition',
      'concept_completion',
      'sentence_completion'
    ],
    preferredMatchStyles: [
      'country_capital',
      'term_definition',
      'cause_effect',
      'process_result'
    ],
    preferredTfStyles: [
      'historical_geographical',
      'cause_effect',
      'direct_factual',
      'conceptual',
      'application_observation'
    ],
    subjectSpecificInstructions: `GEOGRAPHY ASSESSMENT RULES:
- Test physical landforms, climatic factors, hydrological and tectonic processes, spatial locations, resource distribution, and human-environment interactions.`
  },
  computer_science: {
    domain: 'computer_science',
    label: 'Computer Science',
    supportsCalculations: true,
    supportsFormulas: true,
    supportsExperimental: false,
    preferredMcqStyles: [
      'application',
      'analytical',
      'direct_conceptual',
      'error_identification',
      'comparison',
      'scenario',
      'cause_effect',
      'numerical_calculation'
    ],
    preferredFillBlankStyles: [
      'scientific_terminology',
      'definition',
      'concept_completion',
      'numerical_completion',
      'sentence_completion'
    ],
    preferredMatchStyles: [
      'term_definition',
      'structure_function',
      'process_result',
      'cause_effect'
    ],
    preferredTfStyles: [
      'conceptual',
      'direct_factual',
      'cause_effect',
      'application_observation',
      'mathematical'
    ],
    subjectSpecificInstructions: `COMPUTER SCIENCE ASSESSMENT RULES:
- Test algorithmic complexity (Big-O), data structures, programming logic, output prediction, debugging/error identification, networking protocols, and system architecture.`
  },
  language: {
    domain: 'language',
    label: 'Language & Literature',
    supportsCalculations: false,
    supportsFormulas: false,
    supportsExperimental: false,
    preferredMcqStyles: [
      'application',
      'error_identification',
      'direct_conceptual',
      'comparison',
      'analytical',
      'scenario'
    ],
    preferredFillBlankStyles: [
      'sentence_completion',
      'definition',
      'concept_completion'
    ],
    preferredMatchStyles: [
      'term_definition',
      'process_result'
    ],
    preferredTfStyles: [
      'conceptual',
      'direct_factual',
      'application_observation'
    ],
    subjectSpecificInstructions: `LANGUAGE ASSESSMENT RULES:
- Focus on grammar, syntax, vocabulary in context, rhetorical devices, sentence correction, and reading comprehension.`
  },
  general: {
    domain: 'general',
    label: 'General Academic',
    supportsCalculations: false,
    supportsFormulas: false,
    supportsExperimental: false,
    preferredMcqStyles: [
      'direct_conceptual',
      'application',
      'scenario',
      'cause_effect',
      'analytical',
      'comparison',
      'error_identification'
    ],
    preferredFillBlankStyles: [
      'definition',
      'concept_completion',
      'scientific_terminology',
      'sentence_completion'
    ],
    preferredMatchStyles: [
      'term_definition',
      'cause_effect',
      'process_result',
      'structure_function'
    ],
    preferredTfStyles: [
      'direct_factual',
      'conceptual',
      'cause_effect',
      'application_observation'
    ],
    subjectSpecificInstructions: `ACADEMIC ASSESSMENT RULES:
- Balance conceptual understanding, practical application, cause-and-effect reasoning, and comparison of key principles.`
  }
};

/**
 * Detects the academic subject domain from topic string and extracted concepts.
 */
export function detectAcademicSubject(
  topic: string,
  knowledgeText: string = ''
): SubjectAssessmentProfile {
  const sample = `${topic} ${knowledgeText.slice(0, 3500)}`.toLowerCase();

  const scores: Record<AcademicSubjectDomain, number> = {
    mathematics: 0,
    physics: 0,
    chemistry: 0,
    biology: 0,
    history: 0,
    geography: 0,
    computer_science: 0,
    language: 0,
    general: 1
  };

  const bump = (domain: AcademicSubjectDomain, pattern: RegExp, weight: number) => {
    const matches = sample.match(pattern);
    if (matches) scores[domain] += matches.length * weight;
  };

  // Prioritize explicit subject mentions in the primary topic string
  const lowerTopic = String(topic || '').toLowerCase();
  if (/\b(math|mathematics|algebra|calculus|geometry|trigonometry|quadratic|polynomial|arithmetic|statistics|probability|matrix|matrices|derivative|integral)\b/.test(lowerTopic)) scores.mathematics += 30;
  if (/\b(physics|mechanics|optics|thermodynamics|kinematics|electromagnetism|quantum|relativity|circuit|newton|force|motion|wave|light|refraction|gravitation)\b/.test(lowerTopic)) scores.physics += 30;
  if (/\b(chemistry|chemical|periodic\s+table|stoichiometry|acid|base|redox|covale|ionic|molecule|atom|reaction|organic\s+chemistry|thermochemistry|electrochemistry)\b/.test(lowerTopic)) scores.chemistry += 30;
  if (/\b(biology|biological|cell|cellular|photosynthesis|respiration|mitosis|meiosis|genetics|dna|rna|enzyme|ecosystem|anatomy|physiology|evolution|botany|zoology)\b/.test(lowerTopic)) scores.biology += 30;
  if (/\b(history|historical|revolution|empire|dynasty|war|treaty|constitution|colonial|ancient|medieval|renaissance|industrial\s+revolution|civilization)\b/.test(lowerTopic)) scores.history += 30;
  if (/\b(geography|geographical|continent|climate|tectonic|monsoon|latitude|longitude|topography|ocean|river|mountain|population|urbanization|atmosphere)\b/.test(lowerTopic)) scores.geography += 30;
  if (/\b(computer\s+science|programming|algorithm|data\s+structure|software|database|sql|python|javascript|binary\s+tree|recursion|operating\s+system|network|compiler|cybersecurity)\b/.test(lowerTopic)) scores.computer_science += 30;
  if (/\b(english|grammar|literature|vocabulary|syntax|poetry|metaphor|linguistics|comprehension|verb|adjective)\b/.test(lowerTopic)) scores.language += 30;

  bump('mathematics', /\b(equation|quadratic|polynomial|hypotenuse|triangle|rectangle|circle|radius|diameter|derivative|integral|Pythagoras|discriminant|logarithm|matrix|probability|integer|fraction|ratio|perimeter|slope)\b/gi, 3);
  bump('physics', /\b(velocity|acceleration|momentum|inertia|newton|joule|watt|refractive|snell|wavelength|photon|ohm|voltage|current|resistance|magnetic|kinetic\s+energy|potential\s+energy|friction|gravity|buoyancy|thermodynamics|lens|mirror)\b/gi, 3);
  bump('chemistry', /\b(electron|proton|neutron|atomic\s+number|valence|covalent|ionic|molarity|mole|avogadro|catalyst|exothermic|endothermic|oxidation|reduction|acid|alkali|pH|precipitate|halogens|noble\s+gas|polymer|isomer|enthalpy)\b/gi, 3);
  bump('biology', /\b(mitochondria|mitochondrion|chloroplast|ribosome|nucleus|cytoplasm|membrane|osmosis|diffusion|ATP|glucose|chlorophyll|stomata|xylem|phloem|artery|vein|ventricle|chromosome|allele|genotype|phenotype|decomposer|enzyme)\b/gi, 3);
  bump('history', /\b(century|treaty|monarchy|parliament|amendment|rebellion|independence|emperor|imperial|republic|constitution|declaration|dynasty|feudal|industrialization|nationalism|sovereignty)\b/gi, 3);
  bump('geography', /\b(equator|hemisphere|tropic|crust|mantle|lithosphere|weathering|erosion|delta|estuary|glacier|precipitation|humidity|biome|tundra|savanna|peninsula|archipelago|capital\s+city)\b/gi, 3);
  bump('computer_science', /\b(array|linked\s+list|hash\s+table|stack|queue|recursion|time\s+complexity|big-o|sorting|binary\s+search|compiler|pointer|variable|loop|function|boolean|tcp|http|encryption)\b/gi, 3);
  bump('language', /\b(noun|pronoun|verb|adverb|adjective|preposition|conjunction|metaphor|simile|alliteration|stanza|protagonist|tense|passive\s+voice|active\s+voice|clause)\b/gi, 3);

  let bestDomain: AcademicSubjectDomain = 'general';
  let bestScore = scores.general;

  (Object.keys(scores) as AcademicSubjectDomain[]).forEach((domain) => {
    if (scores[domain] > bestScore) {
      bestScore = scores[domain];
      bestDomain = domain;
    }
  });

  return SUBJECT_PROFILES[bestDomain];
}

/**
 * Varied natural question opening hints grouped by cognitive style so no quiz
 * ever falls into a repetitive "Which of the following..." loop.
 */
const NATURAL_OPENING_HINTS_BY_STYLE: Record<string, string[]> = {
  direct_conceptual: [
    'What is the primary role of...',
    'Why does...',
    'How does...',
    'What happens when...',
    'What causes...',
    'In what way does...'
  ],
  application: [
    'A student sets up...',
    'When applying...',
    'How would changing...',
    'In a practical system where...',
    'What effect would...',
    'To achieve..., which adjustment...'
  ],
  scenario: [
    'A learner observes that...',
    'Consider a situation in which...',
    'During a field observation,...',
    'While testing a system,...',
    'Suppose an object is placed...',
    'An engineer notices that...'
  ],
  cause_effect: [
    'Why does increasing...',
    'What is the direct consequence of...',
    'How does a decrease in... affect...',
    'What happens to... when... remains constant?',
    'Which mechanism explains why...'
  ],
  numerical_calculation: [
    'Calculate the...',
    'Determine the value of...',
    'Find the magnitude of...',
    'If a system operates at..., what is the resulting...',
    'How much... is produced when...'
  ],
  analytical: [
    'Why are... structurally adapted to...',
    'How does the absence of... alter...',
    'What underlying principle explains...',
    'Which reasoning best accounts for...'
  ],
  comparison: [
    'How does... differ fundamentally from...?',
    'What distinguishes... from...?',
    'Unlike..., how does... operate?',
    'When comparing... and..., what is the key contrast?'
  ],
  experimental_observation: [
    'During a laboratory investigation,...',
    'When a sample is treated with..., what does the observation indicate?',
    'An experiment shows that... Which conclusion is supported?',
    'In a controlled test, bubbles/changes appear when...'
  ],
  error_identification: [
    'A student claims that... What is the flaw in this reasoning?',
    'A learner calculates... by... What did the learner actually compute?',
    'Which correction resolves the error in the claim that...?',
    'Why is the statement "..." scientifically inaccurate?'
  ],
  interpretation: [
    'Given the relationship between... and..., what trend emerges as... increases?',
    'From the stated measurements of..., which conclusion follows?',
    'Based on the observed data where..., how does the system behave?'
  ]
};

/**
 * Plans an intelligent per-question style, Bloom level, and opening-diversity blueprint
 * for N questions based on questionType, difficulty, and detected subject profile.
 */
export function planQuestionBlueprints(params: {
  questionCount: number;
  questionType: QuizQuestionType;
  difficulty: DifficultyLevel;
  subjectProfile: SubjectAssessmentProfile;
  hasFormulasOrNumbers: boolean;
}): QuestionSlotBlueprint[] {
  const { questionCount, questionType, difficulty, subjectProfile, hasFormulasOrNumbers } = params;
  const blueprints: QuestionSlotBlueprint[] = [];

  const bloomCycle: BloomCognitiveLevel[] =
    difficulty === 'Easy'
      ? ['Remember', 'Understand', 'Remember', 'Apply', 'Understand']
      : difficulty === 'Hard'
      ? ['Apply', 'Analyze', 'Evaluate', 'Analyze', 'Apply', 'Understand']
      : ['Understand', 'Apply', 'Analyze', 'Remember', 'Apply', 'Understand'];

  if (questionType === 'MCQ') {
    let styles = [...subjectProfile.preferredMcqStyles];
    if (!subjectProfile.supportsCalculations && !hasFormulasOrNumbers) {
      styles = styles.filter((s) => s !== 'numerical_calculation');
    }
    if (styles.length === 0) {
      styles = ['direct_conceptual', 'application', 'scenario', 'cause_effect', 'analytical', 'comparison'];
    }

    for (let i = 0; i < questionCount; i++) {
      const style = styles[i % styles.length];
      const hints = NATURAL_OPENING_HINTS_BY_STYLE[style] || NATURAL_OPENING_HINTS_BY_STYLE.direct_conceptual;
      const hint = hints[(i + Math.floor(i / styles.length)) % hints.length];
      blueprints.push({
        index: i,
        style,
        bloomLevel: bloomCycle[i % bloomCycle.length],
        suggestedOpeningHint: hint
      });
    }
  } else if (questionType === 'FillBlank') {
    let styles = [...subjectProfile.preferredFillBlankStyles];
    if (!subjectProfile.supportsFormulas && !hasFormulasOrNumbers) {
      styles = styles.filter((s) => s !== 'formula_completion' && s !== 'numerical_completion');
    }
    if (styles.length === 0) {
      styles = ['definition', 'scientific_terminology', 'concept_completion', 'sentence_completion'];
    }
    const fbOpenings = [
      'Start with the defining clause leading naturally to the blank',
      'Start with a conditional or causal "When..." / "During..." clause',
      'Place the blank mid-sentence after a clear subject context',
      'Frame as a quantitative or unit relationship',
      'Frame as a structural or functional completion'
    ];
    for (let i = 0; i < questionCount; i++) {
      blueprints.push({
        index: i,
        style: styles[i % styles.length],
        bloomLevel: bloomCycle[i % bloomCycle.length],
        suggestedOpeningHint: fbOpenings[i % fbOpenings.length]
      });
    }
  } else if (questionType === 'MatchFollowing') {
    const styles = subjectProfile.preferredMatchStyles;
    const matchOpenings = [
      'Match each core term in Column A with its corresponding definition in Column B.',
      'Pair each scientific process or mechanism with its direct outcome.',
      'Connect each structure, formula, or principle with its primary function or application.',
      'Match each cause or experimental condition with its resulting effect.',
      'Pair each key concept or figure with its verified contribution or attribute.'
    ];
    for (let i = 0; i < questionCount; i++) {
      blueprints.push({
        index: i,
        style: styles[i % styles.length],
        bloomLevel: bloomCycle[i % bloomCycle.length],
        suggestedOpeningHint: matchOpenings[i % matchOpenings.length]
      });
    }
  } else {
    // True / False: plan a balanced, non-alternating truth distribution (e.g. T, F, F, T, T, F, T, F, F, T)
    const styles = subjectProfile.preferredTfStyles;
    const truthPattern = buildBalancedNonAlternatingTruthSchedule(questionCount);
    const tfOpenings = [
      'Direct declarative statement about a core mechanism or property',
      'Cause-and-effect relationship statement ("Increasing... causes...")',
      'Comparative statement contrasting two related concepts',
      'Experimental or applied observation statement',
      'Quantitative or structural statement'
    ];
    for (let i = 0; i < questionCount; i++) {
      blueprints.push({
        index: i,
        style: styles[i % styles.length],
        bloomLevel: bloomCycle[i % bloomCycle.length],
        suggestedOpeningHint: tfOpenings[i % tfOpenings.length],
        targetTruthValue: truthPattern[i]
      });
    }
  }

  return blueprints;
}

/**
 * Generates a balanced sequence of True/False booleans (~50% True, ~50% False)
 * that deliberately avoids a mechanical T-F-T-F-T-F alternating pattern.
 */
export function buildBalancedNonAlternatingTruthSchedule(count: number): boolean[] {
  if (count <= 0) return [];
  if (count === 1) return [true];
  if (count === 2) return [true, false];
  if (count === 3) return [true, false, false];

  // Base non-alternating block of 8: 4 True, 4 False, with pairs like T, F, F, T, T, F, T, F
  const block = [true, false, false, true, true, false, true, false];
  const result: boolean[] = [];
  for (let i = 0; i < count; i++) {
    result.push(block[i % block.length]);
  }
  return result;
}

/**
 * Extracts a normalized opening stem signature from a question prompt
 * to detect mechanical repetition (e.g., "which of the following", "which concept corresponds").
 */
export function extractOpeningSignature(question: string): string {
  const cleaned = String(question || '')
    .toLowerCase()
    .replace(/^true\s+or\s+false:\s*/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  if (/^which\s+of\s+the\s+following\b/.test(cleaned)) return 'which_of_the_following';
  if (/^which\s+concept\s+(?:corresponds|accurately|best)\b/.test(cleaned)) return 'which_concept_corresponds';
  if (/^which\s+statement\s+(?:is\s+correct|best\s+describes|accurately)\b/.test(cleaned)) return 'which_statement_describes';
  if (/^which\s+option\s+best\s+describes\b/.test(cleaned)) return 'which_option_describes';
  if (/^what\s+is\s+the\s+correct\s+definition\s+of\b/.test(cleaned)) return 'what_is_correct_definition';
  if (/^which\s+of\s+these\s+represents\b/.test(cleaned)) return 'which_of_these_represents';
  if (/^complete\s+the\s+statement\b/.test(cleaned)) return 'complete_the_statement';

  const words = cleaned.split(' ').slice(0, 3);
  return words.join('_');
}

/**
 * Rewrites mechanical repetitive question openings ("Which of the following...",
 * "Which concept corresponds to...", "Complete the statement: ...") into varied,
 * natural teacher-crafted sentence structures while preserving the exact question meaning.
 */
export function rewriteRepetitiveQuestionOpening(
  question: string,
  questionIndex: number,
  questionType: QuizQuestionType
): string {
  let q = String(question || '').trim();
  if (!q) return q;

  if (questionType === 'FillBlank') {
    // Strip repetitive "Complete the statement: " prefix so the sentence stands naturally on its own
    if (/^complete\s+the\s+statement:\s*/i.test(q)) {
      const stripped = q.replace(/^complete\s+the\s+statement:\s*/i, '').trim();
      if (stripped.length >= 12) {
        return stripped.charAt(0).toUpperCase() + stripped.slice(1);
      }
    }
    return q;
  }

  if (questionType === 'TF') {
    // Strip artificial "True or False: " prefix so statements read as clean declarative claims
    if (/^true\s+or\s+false:\s*/i.test(q)) {
      const stripped = q.replace(/^true\s+or\s+false:\s*/i, '').trim();
      if (stripped.length >= 10) {
        return stripped.charAt(0).toUpperCase() + stripped.slice(1);
      }
    }
    return q;
  }

  // Rewrite "Which concept corresponds to the following principle: <detail>?" or "Which concept accurately describes: <detail>?"
  const conceptCorrespondsMatch = q.match(
    /^which\s+concept\s+(?:corresponds\s+to\s+the\s+following\s+principle|accurately\s+describes|best\s+describes|refers\s+to)\s*:\s*(.+?)\??$/i
  );
  if (conceptCorrespondsMatch) {
    const core = conceptCorrespondsMatch[1].replace(/[.?!]+$/, '').trim();
    const cleanCore = core.charAt(0).toLowerCase() + core.slice(1);
    const variants = [
      `What term describes ${cleanCore}?`,
      `In an investigation, a process is observed to involve ${cleanCore}. How is this phenomenon classified?`,
      `How do scientists refer to ${cleanCore}?`,
      `When analyzing ${cleanCore}, which principle is being demonstrated?`,
      `What is responsible for ${cleanCore}?`,
      `During a study session, a student examines ${cleanCore}. Which concept does this illustrate?`
    ];
    return variants[questionIndex % variants.length];
  }

  // Rewrite excess "Which of the following best describes <X>?" / "Which of the following describes <X>?"
  const wotfDescribesMatch = q.match(
    /^which\s+of\s+the\s+following\s+(?:best\s+|accurately\s+|correctly\s+)?(?:describes|defines|explains|characterizes)\s+(.+?)\??$/i
  );
  if (wotfDescribesMatch) {
    const target = wotfDescribesMatch[1].replace(/[.?!]+$/, '').trim();
    const variants = [
      `What is the primary characteristic or function of ${target}?`,
      `How does ${target} operate in practice?`,
      `Why is ${target} significant?`,
      `What distinguishes ${target} from other related processes?`,
      `How would you explain the mechanism of ${target}?`
    ];
    return variants[questionIndex % variants.length];
  }

  // Rewrite "Which of the following is the main function of <X>?" / "Which of the following is <X>?"
  const wotfIsMatch = q.match(
    /^which\s+of\s+the\s+following\s+(?:is|represents|identifies)\s+(.+?)\??$/i
  );
  if (wotfIsMatch) {
    const target = wotfIsMatch[1].replace(/[.?!]+$/, '').trim();
    const variants = [
      `What ${/^(the|a|an)\b/i.test(target) ? 'is' : 'represents'} ${target}?`,
      `Identify ${target}.`,
      `How is ${target} defined?`,
      `Determine ${target}.`
    ];
    return variants[questionIndex % variants.length];
  }

  return q;
}

/**
 * Enforces quiz-wide opening diversity so no single opening stem is overused.
 */
export function enforceOpeningDiversityAcrossQuiz(
  questions: QuizQuestionPayload[]
): QuizQuestionPayload[] {
  const sigCounts = new Map<string, number>();
  let prevSig = '';

  return questions.map((q, idx) => {
    let text = q.question;
    // Always clean TF "True or False:" prefix and FillBlank "Complete the statement:" prefix
    if (q.type === 'TF' || q.type === 'FillBlank') {
      text = rewriteRepetitiveQuestionOpening(text, idx, q.type);
    }

    let sig = extractOpeningSignature(text);
    const currentCount = sigCounts.get(sig) || 0;

    // Rewrite if it's a banned template stem or if the same opening stem has already been used >= 2 times or back-to-back
    if (
      sig === 'which_concept_corresponds' ||
      sig === 'which_option_describes' ||
      sig === 'what_is_correct_definition' ||
      (sig === 'which_of_the_following' && currentCount >= 1) ||
      currentCount >= 2 ||
      (sig && sig === prevSig)
    ) {
      const rewritten = rewriteRepetitiveQuestionOpening(text, idx, q.type);
      if (rewritten !== text) {
        text = rewritten;
        sig = extractOpeningSignature(text);
      }
    }

    sigCounts.set(sig, (sigCounts.get(sig) || 0) + 1);
    prevSig = sig;
    return {
      ...q,
      question: text
    };
  });
}

/**
 * Common scientific unit, symbol, number-word, and biological singular/plural equivalencies
 * for Fill-in-the-Blank answer validation (Section 4.B).
 */
const EQUIVALENT_ANSWER_GROUPS: string[][] = [
  ['newton', 'newtons', 'n'],
  ['joule', 'joules', 'j'],
  ['watt', 'watts', 'w'],
  ['pascal', 'pascals', 'pa'],
  ['hertz', 'hz'],
  ['ohm', 'ohms', 'ω', 'omega'],
  ['volt', 'volts', 'v'],
  ['ampere', 'amperes', 'amp', 'amps', 'a'],
  ['coulomb', 'coulombs', 'c'],
  ['kelvin', 'kelvins', 'k'],
  ['meter', 'meters', 'metre', 'metres', 'm'],
  ['kilogram', 'kilograms', 'kg'],
  ['second', 'seconds', 's', 'sec'],
  ['mitochondrion', 'mitochondria'],
  ['chloroplast', 'chloroplasts'],
  ['ribosome', 'ribosomes'],
  ['alveolus', 'alveoli'],
  ['stoma', 'stomata'],
  ['nucleus', 'nuclei'],
  ['chromosome', 'chromosomes'],
  ['decomposer', 'decomposers'],
  ['artery', 'arteries'],
  ['vein', 'veins'],
  ['capillary', 'capillaries'],
  ['zero', '0'],
  ['one', '1'],
  ['two', '2'],
  ['three', '3'],
  ['four', '4'],
  ['five', '5'],
  ['six', '6'],
  ['seven', '7'],
  ['eight', '8'],
  ['nine', '9'],
  ['ten', '10'],
  ['180', '180°', '180 degrees'],
  ['360', '360°', '360 degrees'],
  ['90', '90°', '90 degrees'],
  ['carbon dioxide', 'co2'],
  ['water', 'h2o'],
  ['oxygen', 'o2'],
  ['adenosine triphosphate', 'atp'],
  ['deoxyribonucleic acid', 'dna'],
  ['ribonucleic acid', 'rna']
];

/**
 * Expands a Fill-in-the-Blank expected answer into a comprehensive list of
 * scientifically and grammatically valid equivalent answers.
 */
export function expandFillBlankAcceptedAnswers(
  primaryAnswer: string,
  existingAccepted: string[] = []
): string[] {
  const base = String(primaryAnswer || '').trim();
  if (!base) return existingAccepted;

  const set = new Set<string>();
  const addVariant = (v: string) => {
    const t = String(v || '').trim();
    if (t) set.add(t);
  };

  addVariant(base);
  addVariant(base.toLowerCase());
  existingAccepted.forEach(addVariant);

  // Strip LaTeX wrappers ($...$, \ce{...}, \text{...}) so plain-text student input matches
  const plain = base
    .replace(/\$+/g, '')
    .replace(/\\(?:ce|text|mathrm)\{([^}]*)\}/g, '$1')
    .replace(/\\pi\b/g, 'pi')
    .replace(/\\times\b/g, 'x')
    .replace(/\\cdot\b/g, '*')
    .trim();
  if (plain && plain !== base) {
    addVariant(plain);
    addVariant(plain.toLowerCase());
  }

  const lowerPlain = plain.toLowerCase();

  // Check synonym/unit groups
  for (const group of EQUIVALENT_ANSWER_GROUPS) {
    if (group.includes(lowerPlain)) {
      for (const eq of group) {
        addVariant(eq);
        if (eq.length === 1 || eq === 'pa' || eq === 'hz') {
          addVariant(eq.toUpperCase());
        } else {
          addVariant(eq.charAt(0).toUpperCase() + eq.slice(1));
        }
      }
    }
  }

  // Basic singular/plural variant for multi-letter words
  if (/^[a-z]{4,}$/i.test(plain)) {
    if (lowerPlain.endsWith('s') && !lowerPlain.endsWith('ss') && !lowerPlain.endsWith('is') && !lowerPlain.endsWith('us')) {
      addVariant(plain.slice(0, -1));
    } else if (!lowerPlain.endsWith('s')) {
      addVariant(`${plain}s`);
    }
  }

  // Numerical value with unit (e.g. "60 cm^2" -> also accept "60")
  const numWithUnit = plain.match(/^(-?\d+(?:\.\d+)?)\s*([a-zA-Z°%²³^0-9/\s-]+)$/);
  if (numWithUnit) {
    addVariant(numWithUnit[1]);
  }

  return Array.from(set);
}

/**
 * Evaluates a student's Fill-in-the-Blank submission with case normalization,
 * LaTeX/punctuation stripping, unit/symbol synonym matching, and numerical tolerance.
 */
export function gradeFillBlankAnswer(
  userInput: string,
  expectedPrimary: string,
  acceptedAnswers: string[] = [],
  numericTolerance = 0.02
): boolean {
  const normalize = (val: string) =>
    String(val || '')
      .toLowerCase()
      .replace(/\$+/g, '')
      .replace(/\\(?:ce|text|mathrm)\{([^}]*)\}/g, '$1')
      .replace(/[.,!?;:'"`()[\]{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const normUser = normalize(userInput);
  if (!normUser) return false;

  const allAccepted = expandFillBlankAcceptedAnswers(expectedPrimary, acceptedAnswers);
  const normCandidates = allAccepted.map(normalize).filter(Boolean);

  // 1. Direct normalized match against any accepted variant
  if (normCandidates.includes(normUser)) {
    return true;
  }

  // 2. Article-insensitive match ("the mitochondrion" vs "mitochondrion")
  const stripArticle = (s: string) => s.replace(/^(?:the|a|an)\s+/i, '').trim();
  const userNoArticle = stripArticle(normUser);
  if (userNoArticle && normCandidates.some((c) => stripArticle(c) === userNoArticle)) {
    return true;
  }

  // 3. Numerical tolerance match (e.g. "9.8" vs "9.81" or "60" vs "60 cm2")
  const extractLeadingNumber = (s: string): number | null => {
    const m = s.match(/^(-?\d+(?:\.\d+)?)(?:\s*[a-z°%²³^0-9/-]+)?$/i);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : null;
  };

  const userNum = extractLeadingNumber(userNoArticle);
  if (userNum !== null) {
    for (const cand of normCandidates) {
      const candNum = extractLeadingNumber(stripArticle(cand));
      if (candNum !== null) {
        const tol = Math.max(numericTolerance, Math.abs(candNum) * 0.005);
        if (Math.abs(userNum - candNum) <= tol) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Authoritative Subject Knowledge Corpus for Internet Sources Mode.
 * Enriches internet research queries with verified, peer-reviewed facts, equations,
 * numerical examples, experimental observations, and misconceptions across all 7 core subjects
 * so Internet quizzes always have rich depth even when live external APIs return short summaries.
 */
export function getAuthoritativeInternetSubjectCorpus(topic: string): string {
  const profile = detectAcademicSubject(topic);
  const lower = String(topic || '').toLowerCase();

  const lightAndOpticsCorpus = `
[CONCEPT AREA: Light — Nature, Electromagnetic Properties & Wave-Particle Duality]
Light is transverse electromagnetic radiation that propagates through space as oscillating electric and magnetic fields and can be perceived by the human eye.
Wave-Particle Duality of Light states that light exhibits both continuous wave phenomena (interference, diffraction, polarization) and discrete particle behavior as quantized energy packets called photons.
Photon Energy is directly proportional to the electromagnetic frequency of light according to the Planck-Einstein relation ($E = h f = \\frac{h c}{\\lambda}$).
Speed of Light in Vacuum is a universal physical constant equal to approximately $c = 3.0 \\times 10^8\\text{ m/s}$ ($299,792,458\\text{ m/s}$), which is the maximum speed at which energy and information can travel.
Wave Speed Equation relates the speed of light to its wavelength and frequency by the formula $c = f \\lambda$, where $\\lambda$ is wavelength and $f$ is frequency.
Visible Light Spectrum is the portion of the electromagnetic spectrum detectable by the human eye, spanning wavelengths from approximately $380\\text{ nm}$ (violet) to $750\\text{ nm}$ (red).
Rectilinear Propagation of Light is the fundamental property by which light travels in straight lines called rays within a homogeneous, uniform transparent medium, leading to the formation of sharp shadows and eclipses.

[CONCEPT AREA: Laws of Reflection, Plane Mirrors & Spherical Mirrors]
Reflection of Light is the phenomenon in which a light ray striking a boundary between two media bounces back into the original medium.
First Law of Reflection states that the incident ray, the reflected ray, and the normal to the reflecting surface at the point of incidence all lie in the same plane.
Second Law of Reflection states that the angle of incidence is always equal to the angle of reflection ($\\theta_i = \\theta_r$), where both angles are measured from the normal.
Regular Specular Reflection occurs when parallel light rays strike a smooth, polished surface like a plane mirror and reflect as parallel rays, forming a clear image.
Diffuse Irregular Reflection occurs when parallel light rays strike a rough or uneven surface and scatter in many directions, enabling non-luminous objects to be seen from different angles.
Plane Mirror Image is always virtual, erect, laterally inverted, of the same size as the object ($m = +1$), and located at the same perpendicular distance behind the mirror as the object is in front.
Concave Mirror is a converging spherical mirror whose reflecting surface curves inward toward the center of the sphere, capable of forming real or virtual images depending on object distance.
Convex Mirror is a diverging spherical mirror whose reflecting surface bulges outward toward the light source, always forming a diminished, virtual, and erect image with a wide field of view.
Focal Length of a Spherical Mirror is half of its radius of curvature ($f = \\frac{R}{2}$), representing the distance from the pole to the principal focus.
Mirror Formula defines the quantitative relationship among object distance $u$, image distance $v$, and focal length $f$ for spherical mirrors ($\\frac{1}{f} = \\frac{1}{v} + \\frac{1}{u}$).
Linear Magnification of a Mirror is the ratio of image height to object height ($m = \\frac{h_i}{h_o} = -\\frac{v}{u}$), where a negative sign indicates a real and inverted image.

[CONCEPT AREA: Refraction of Light, Snell's Law, Lenses & Optical Phenomena]
Refraction of Light is the change in direction (bending) of a light wave when it passes obliquely from one transparent medium into another due to a change in phase speed.
First Law of Refraction states that the incident ray, the refracted ray, and the normal to the interface at the point of incidence all lie in the same plane.
Snell's Law of Refraction states that the ratio of the sine of the angle of incidence to the sine of the angle of refraction is constant for a given pair of media ($n_1 \\sin\\theta_1 = n_2 \\sin\\theta_2$).
Absolute Refractive Index is the dimensionless ratio of the speed of light in vacuum to the speed of light in a given transparent medium ($n = \\frac{c}{v}$).
Optical Density Bending Rule states that light slows down and bends toward the normal when entering an optically denser medium ($n_2 > n_1$), and speeds up and bends away from the normal when entering a rarer medium ($n_2 < n_1$).
Total Internal Reflection is the complete reflection of light back into an optically denser medium when light travels toward a rarer medium at an angle of incidence greater than the critical angle ($\\theta_i > \\theta_c$, where $\\sin\\theta_c = \\frac{1}{n}$).
Thin Lens Formula relates the focal length $f$, object distance $u$, and image distance $v$ for convex and concave spherical lenses ($\\frac{1}{f} = \\frac{1}{v} - \\frac{1}{u}$).
Power of a Lens is the reciprocal of its focal length in meters ($P = \\frac{1}{f}$, measured in Dioptres, $\\text{D}$), positive for converging convex lenses and negative for diverging concave lenses.
Optical Dispersion is the splitting of white light into its constituent seven spectral colors (VIBGYOR) when passing through a transparent glass prism because the refractive index varies with wavelength (violet bends most, red bends least).
Rayleigh Scattering is the wavelength-dependent elastic scattering of light by particles much smaller than the wavelength of light ($I \\propto \\frac{1}{\\lambda^4}$), explaining why the daytime sky appears blue and sunsets appear red.
Diffraction of Waves is the bending and spreading of light waves around the sharp edges of an obstacle or through a narrow slit comparable in size to the wavelength.
`.trim();

  if (/\b(light|optic|reflect|refract|mirror|lens|lenses|prism|snell|photon|spectrum|dispersion|diffraction|polarization|ray|focal\s+length|dioptre|human\s+eye)\b/i.test(lower)) {
    return lightAndOpticsCorpus;
  }

  const corpora: Record<AcademicSubjectDomain, string> = {
    physics: `
${lightAndOpticsCorpus}

[CONCEPT AREA: Classical Mechanics & Laws of Motion]
Newton's First Law of Motion states that a body remains at rest or in uniform motion in a straight line unless acted upon by a net external force.
Inertia is the natural tendency of an object to resist any change in its state of rest or uniform motion and is directly proportional to its mass.
Newton's Second Law of Motion states that the net external force acting on a body equals mass multiplied by acceleration ($F = m \\cdot a$, measured in Newtons).
Newton's Third Law of Motion states that for every action force there is an equal and opposite reaction force ($F_{AB} = -F_{BA}$) acting on two different interacting bodies.
Linear Momentum is the product of a body's mass and velocity ($p = m \\cdot v$, measured in $\\text{kg}\\cdot\\text{m/s}$).
Conservation of Linear Momentum states that the total momentum of an isolated system remains constant when the net external force is zero.
Impulse is the product of average force and the time interval over which it acts ($J = F \\cdot \\Delta t$), equaling the change in momentum.
Static Friction is the resistive contact force that prevents two stationary surfaces from sliding past each other up to a maximum threshold.
Kinetic Friction is the retarding contact force acting between two surfaces that are actively sliding relative to each other.
Centripetal Acceleration is the inward radial acceleration ($a_c = \\frac{v^2}{r}$) directed toward the center of a circular path that keeps a body in uniform circular motion.

[CONCEPT AREA: Kinematics, Work, Energy & Power]
Average Speed is the total path distance traveled divided by the total elapsed time ($v = \\frac{d}{t}$).
Acceleration is the rate of change of velocity with respect to time ($a = \\frac{v - u}{t}$, measured in $\\text{m/s}^2$).
Mechanical Work is the energy transferred when a force displaces an object along the direction of the force ($W = F \\cdot d \\cdot \\cos\\theta$, measured in Joules).
Kinetic Energy is the mechanical energy possessed by a moving object due to its motion ($K = \\frac{1}{2} m v^2$), which quadruples when speed doubles.
Gravitational Potential Energy is the energy stored in an object due to its vertical position in a gravitational field ($U = m g h$).
Mechanical Power is the rate at which work is performed or energy is transferred per unit time ($P = \\frac{W}{t}$, measured in Watts).
Law of Conservation of Energy states that energy cannot be created or destroyed in an isolated system, only transformed from one form to another.
Hooke's Law states that the restoring force of an ideal elastic spring is directly proportional to its displacement from equilibrium ($F = -k x$).

[CONCEPT AREA: Electricity, Magnetism & Thermal Physics]
Electric Current is the rate of flow of electric charge past a cross-sectional point in a conductor ($I = \\frac{Q}{t}$, measured in Amperes).
Ohm's Law states that the electric current through an ohmic conductor at constant temperature is directly proportional to the potential difference ($V = I \\cdot R$).
Electrical Resistance is the opposition offered by a conductor to the flow of electric current ($R = \\rho \\frac{L}{A}$, measured in Ohms, $\\Omega$).
Electric Power Dissipation is the rate at which electrical energy is converted into thermal energy in a circuit component ($P = V \\cdot I = I^2 R$).
Thermal Conduction is the transfer of heat energy through direct microscopic collisions of particles within a solid without bulk movement of matter.
Thermal Convection is the transfer of heat energy by the macroscopic circulation and buoyant movement of a heated fluid.
`.trim(),

    chemistry: `
[CONCEPT AREA: Atomic Structure & Periodic Table]
Atomic Number is the total number of protons in the nucleus of an atom ($Z$), which uniquely defines the identity of a chemical element.
Mass Number is the combined sum of protons and neutrons within an atomic nucleus ($A = Z + N$).
Isotopes are variants of a single chemical element that possess the same number of protons but different numbers of neutrons.
Electronegativity is the relative ability of a bonded atom to attract shared electron pairs toward itself within a covalent bond.
First Ionization Energy is the minimum energy required to remove the most loosely bound valence electron from an isolated gaseous atom.
Atomic Radius is the distance from the atomic nucleus to the outermost stable valence electron orbital, which decreases across a period from left to right.
Noble Gases are the Group 18 elements possessing complete valence electron shells and exhibiting very low chemical reactivity.
Valence Electrons are the electrons occupying the outermost principal energy shell of an atom that participate in chemical bond formation.

[CONCEPT AREA: Chemical Bonding & Intermolecular Forces]
Ionic Bonding is the electrostatic attraction between positively charged cations and negatively charged anions formed by electron transfer.
Covalent Bonding is the chemical link formed when two non-metal atoms share one or more pairs of valence electrons.
Metallic Bonding is the electrostatic attraction between a lattice of positive metal cations and a delocalized sea of mobile valence electrons.
Hydrogen Bonding is a strong dipole-dipole intermolecular attraction occurring when hydrogen is covalently bonded to nitrogen, oxygen, or fluorine.
Law of Conservation of Mass states that total mass remains strictly constant during a chemical reaction because atoms are neither created nor destroyed.
Exothermic Reaction is a chemical transformation that releases net thermal energy to the surroundings, resulting in a negative enthalpy change ($\\Delta H < 0$).
Endothermic Reaction is a chemical transformation that absorbs thermal energy from the surroundings, resulting in a positive enthalpy change ($\\Delta H > 0$).
Oxidation is a chemical process involving the loss of electrons or an increase in the oxidation state of an atom or ion.
Reduction is a chemical process involving the gain of electrons or a decrease in the oxidation state of an atom or ion.
Catalyst is a substance that accelerates the rate of a chemical reaction by providing an alternative pathway with lower activation energy without being consumed.
Activation Energy is the minimum kinetic energy barrier that reacting molecules must possess during a collision to break bonds and form products.

[CONCEPT AREA: Acids, Bases, Equilibrium & Gas Laws]
pH Scale is the negative base-10 logarithm of the hydrogen ion concentration ($\\text{pH} = -\\log_{10}[\\ce{H+}]$) used to measure solution acidity or alkalinity.
Neutralization Reaction is the chemical reaction between an acid and a base that yields a salt and water ($\\ce{H+ + OH- -> H2O}$).
Bronsted-Lowry Acid is any chemical species capable of donating a proton ($\\ce{H+}$) to another substance during a reaction.
Bronsted-Lowry Base is any chemical species capable of accepting a proton ($\\ce{H+}$) via a lone pair of electrons.
Avogadro's Constant is the number of elementary particles ($6.022 \\times 10^{23}\\text{ mol}^{-1}$) contained in exactly one mole of any substance.
Molarity is the concentration of a solution expressed as the number of moles of solute dissolved per liter of solution ($M = \\frac{n}{V}$).
Ideal Gas Law is the equation of state relating pressure, volume, absolute temperature, and moles of an ideal gas ($P V = n R T$).
Boyle's Law states that the pressure of a fixed mass of gas at constant temperature is inversely proportional to its volume ($P_1 V_1 = P_2 V_2$).
Le Chatelier's Principle states that a dynamic chemical equilibrium shifts in the direction that counteracts any imposed change in temperature, pressure, or concentration.
`.trim(),

    biology: `
[CONCEPT AREA: Cell Biology & Organelle Functions]
Mitochondrion is the double-membraned eukaryotic organelle that synthesizes adenosine triphosphate ($\\text{ATP}$) via aerobic cellular respiration.
Chloroplast is the photosynthetic organelle in green plant cells where light energy is converted into chemical energy inside glucose.
Chlorophyll is the green magnesium-containing pigment inside thylakoid membranes that absorbs red and blue wavelengths of light.
Ribosome is the macromolecular cellular machine responsible for translating $\\text{mRNA}$ codons into polypeptide protein chains.
Cell Nucleus is the membrane-bound organelle that houses chromosomal $\\text{DNA}$ and regulates eukaryotic gene transcription.
Plasma Membrane is the selectively permeable phospholipid bilayer that controls the movement of ions and molecules into and out of a cell.
Endoplasmic Reticulum is the interconnected network of cytoplasmic membranes involved in protein folding (rough ER) and lipid synthesis (smooth ER).
Golgi Apparatus is the eukaryotic organelle that modifies, sorts, and packages proteins into vesicles for secretion or cellular delivery.
Lysosome is the digestive organelle containing hydrolytic enzymes that break down worn-out cellular components and foreign macromolecules.
Osmosis is the passive net diffusion of water molecules across a selectively permeable membrane from higher water potential to lower water potential.
Active Transport is the carrier-mediated movement of ions or molecules across a cell membrane against their concentration gradient using $\\text{ATP}$ energy.

[CONCEPT AREA: Photosynthesis, Cellular Respiration & Plant Transport]
Photosynthesis is the anabolic pathway by which autotrophs convert carbon dioxide and water into glucose and oxygen using sunlight.
Cellular Respiration is the catabolic metabolic pathway that oxidizes glucose to release chemical energy stored in $\\text{ATP}$.
Glycolysis is the initial cytoplasmic stage of cellular respiration that splits one six-carbon glucose molecule into two three-carbon pyruvate molecules.
Krebs Cycle is the mitochondrial matrix reaction cycle that oxidizes acetyl-CoA to produce $\\text{CO2}$, $\\text{NADH}$, $\\text{FADH2}$, and $\\text{ATP}$.
Transpiration is the evaporative loss of water vapour from plant leaves into the atmosphere primarily through stomatal pores.
Stomata are microscopic epidermal pores on plant leaves bordered by guard cells that regulate gas exchange and water vapour loss.
Xylem Tissue is the vascular plant tissue composed of lignified vessels that transports water and dissolved minerals upward from roots to shoots.
Phloem Tissue is the vascular plant tissue composed of sieve tube elements that translocates dissolved sugars from leaves to storage and growing tissues.

[CONCEPT AREA: Human Physiology, Genetics & Ecology]
Hemoglobin is the iron-containing oxygen-transport metalloprotein in red blood cells that binds oxygen in the lungs and releases it to tissues.
Alveoli are the microscopic thin-walled air sacs in mammalian lungs that provide a large surface area for gas exchange with pulmonary capillaries.
Nephron is the microscopic functional filtering unit of the vertebrate kidney that removes urea and regulates blood water and salt balance.
Mitosis is the process of eukaryotic nuclear division that produces two genetically identical diploid daughter cells for growth and tissue repair.
Meiosis is the specialized two-stage reduction division that produces four genetically distinct haploid gametes for sexual reproduction.
DNA Replication is the semiconservative enzymatic process by which a double-stranded $\\text{DNA}$ molecule duplicates prior to cell division.
Enzyme is a biological protein catalyst that increases the rate of a specific metabolic reaction by lowering its activation energy via an active site.
Decomposers are heterotrophic bacteria and fungi that break down dead organic matter and recycle inorganic nutrients back into the ecosystem.
`.trim(),

    mathematics: `
[CONCEPT AREA: Algebra & Quadratic Equations]
Quadratic Equation is a second-degree polynomial equation in one variable expressed in standard form as $ax^2 + bx + c = 0$ with $a \\neq 0$.
Quadratic Formula is the closed-form algebraic solution $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$ giving the roots of any quadratic equation.
Discriminant is the algebraic quantity $\\Delta = b^2 - 4ac$ that determines whether a quadratic equation has two distinct real roots, one repeated root, or complex roots.
Vieta's Formulas state that for $ax^2 + bx + c = 0$, the sum of the roots equals $-\\frac{b}{a}$ and the product of the roots equals $\\frac{c}{a}$.
Linear Slope is the constant rate of change $m = \\frac{y_2 - y_1}{x_2 - x_1}$ measuring the steepness and direction of a line in the Cartesian plane.
Arithmetic Progression is a numerical sequence in which the difference between any two consecutive terms is a constant common difference $d$.
Geometric Progression is a numerical sequence in which each term after the first is found by multiplying the previous term by a fixed non-zero common ratio $r$.

[CONCEPT AREA: Geometry, Mensuration & Trigonometry]
Pythagorean Theorem states that in any right-angled triangle, the square of the hypotenuse equals the sum of the squares of the two perpendicular legs ($a^2 + b^2 = c^2$).
Area of a Circle is the region enclosed by a circle of radius $r$, calculated by the formula $A = \\pi r^2$.
Circumference of a Circle is the total perimeter distance around a circle of radius $r$, given by $C = 2\\pi r$.
Area of a Rectangle is the product of its length and width ($A = l \\times w$), while its perimeter is $P = 2(l + w)$.
Triangle Interior Angle Theorem states that the sum of the three interior angles of any Euclidean triangle always equals $180^\\circ$.
Polygon Interior Angle Sum states that the sum of the interior angles of an $n$-sided convex polygon equals $(n - 2) \\times 180^\\circ$.

[CONCEPT AREA: Calculus, Number Theory & Probability]
Derivative of a Function is the instantaneous rate of change $f'(x) = \\lim_{h \\to 0} \\frac{f(x+h)-f(x)}{h}$, representing the slope of the tangent line.
Power Rule of Differentiation states that the derivative of $f(x) = x^n$ with respect to $x$ is $f'(x) = n x^{n-1}$.
Definite Integral represents the net signed area bounded by the graph of a function $f(x)$ and the $x$-axis over an interval $[a, b]$.
Prime Number is a positive integer greater than $1$ that has no positive integer divisors other than $1$ and itself.
Arithmetic Mean is the central tendency measure obtained by dividing the sum of all observations by the total number of observations.
Complementary Probability Rule states that for any event $E$ in a sample space, the probability of $E$ not occurring is $P(E') = 1 - P(E)$.
`.trim(),

    history: `
[CONCEPT AREA: Constitutional & Modern World History]
Magna Carta is the 1215 English charter that established the constitutional principle that the monarch is subject to the rule of law.
Declaration of Independence is the 1776 document drafted primarily by Thomas Jefferson that proclaimed the thirteen American colonies sovereign and independent.
United States Constitution is the 1787 supreme constitutional framework establishing a federal system with legislative, executive, and judicial branches.
Bill of Rights is the 1791 collective name for the first ten amendments to the U.S. Constitution guaranteeing fundamental civil liberties.
French Revolution is the 1789 political and social upheaval in France that dismantled the absolute monarchy and feudal privileges.
Declaration of the Rights of Man is the 1789 French revolutionary civil rights document asserting popular sovereignty and equal treatment under law.
Industrial Revolution is the late-18th-century transition from agrarian handicraft economies to mechanized factory production powered by steam and coal.
Printing Press is the movable-type mechanical printing system pioneered by Johannes Gutenberg around 1440 that accelerated literacy and the Renaissance.
Constitution of India is the supreme constitutional law adopted on 26 January 1950 that established India as a sovereign democratic republic.
Treaty of Versailles is the 1919 peace settlement that formally ended World War I and established the League of Nations.
`.trim(),

    geography: `
[CONCEPT AREA: Physical & World Geography]
Plate Tectonics is the geological theory explaining how Earth's lithospheric plates move over the ductile asthenosphere to drive earthquakes and volcanism.
Coriolis Effect is the apparent deflection of moving air and ocean currents to the right in the Northern Hemisphere and to the left in the Southern Hemisphere due to Earth's rotation.
Rain Shadow Effect is the dry climatic leeward region created when prevailing moist winds lose their moisture through orographic precipitation on the windward side of a mountain range.
Latitude is the angular geographic coordinate measuring distance north or south of the Equator from $0^\\circ$ to $90^\\circ$, governing solar insolation and climate zones.
Longitude is the angular geographic coordinate measuring distance east or west of the Prime Meridian from $0^\\circ$ to $180^\\circ$, determining standard time zones.
Hydrological Cycle is the continuous global circulation of water across Earth's reservoirs via evaporation, transpiration, condensation, precipitation, and runoff.
Pacific Ocean is the largest and deepest oceanic division on Earth, extending from the Arctic in the north to the Southern Ocean and containing the Mariana Trench.
Mount Everest is the highest mountain peak above sea level on Earth at $8,848.86\\text{ m}$, situated in the Mahalangur Himal sub-range of the Himalayas.
Asthenosphere is the mechanically weak, ductile upper region of Earth's mantle directly below the lithosphere that permits tectonic plate motion.
Orographic Precipitation is rainfall or snowfall produced when moist air is forced to rise and cool adiabatically over a mountain barrier.
`.trim(),

    computer_science: `
[CONCEPT AREA: Algorithms, Data Structures & Computing Systems]
Binary Search is a divide-and-conquer search algorithm on sorted arrays that halves the search interval at each step, achieving $O(\\log n)$ time complexity.
Stack Data Structure is a linear collection of elements operating under Last-In, First-Out (LIFO) access via push and pop operations.
Queue Data Structure is a linear collection of elements operating under First-In, First-Out (FIFO) access via enqueue and dequeue operations.
Hash Table is an associative data structure that maps keys to array buckets using a hash function to provide $O(1)$ average-case lookup time.
Recursion is an algorithmic technique where a function invokes itself on smaller instances of the same problem until reaching a terminating base case.
De Morgan's Laws are the Boolean algebra transformation rules stating that $\\neg(A \\land B) \\equiv (\\neg A) \\lor (\\neg B)$ and $\\neg(A \\lor B) \\equiv (\\neg A) \\land (\\neg B)$.
Transmission Control Protocol is the transport-layer network protocol (TCP) that guarantees reliable, ordered, and error-checked delivery of byte streams.
Hypertext Transfer Protocol is the stateless application-layer request-response protocol (HTTP) used for distributed hypermedia communication on the World Wide Web.
Binary Search Tree is a rooted node-based binary tree where every left descendant key is smaller than the node's key and every right descendant key is greater.
Dynamic Programming is an algorithmic optimization method that solves complex problems by caching solutions to overlapping subproblems.
`.trim(),

    language: `
[CONCEPT AREA: Grammar, Syntax & Literary Devices]
In active voice, the grammatical subject performs the action of the verb, whereas in passive voice the subject receives the action.
A metaphor directly equates two unrelated things for rhetorical effect without using "like" or "as", whereas a simile explicitly compares two things using "like" or "as".
Subject-verb agreement requires a singular subject to take a singular verb and a plural subject to take a plural verb, regardless of intervening prepositional phrases.
`.trim(),

    general: `
[CONCEPT AREA: Scientific Method, Research & Analytical Principles]
Empirical Observation is the systematic collection of measurable data and direct evidence to test a scientific or academic hypothesis.
Independent Variable is the controlled experimental factor that a researcher deliberately manipulates to observe its causal effect on a system.
Dependent Variable is the measurable outcome or response variable that changes as a result of variations in the independent variable.
Control Group is the baseline experimental group kept under standard, unchanged conditions to isolate the effect of the independent variable.
Hypothesis is a testable, falsifiable proposed explanation for an observed phenomenon that predicts a specific cause-and-effect relationship.
Correlation vs Causation is the analytical distinction showing that two variables changing together does not by itself prove that one directly causes the other.
Deductive Reasoning is the logical process of deriving specific, necessary conclusions from established general premises or laws.
Inductive Reasoning is the analytical process of formulating general principles and patterns from repeated specific empirical observations.
Peer Review is the critical evaluation of research methods, data validity, and conclusions by independent domain specialists prior to publication.
Homeostasis and Dynamic Equilibrium describe a self-regulating system's ability to maintain internal stability by counteracting external disturbances.
`.trim()
  };

  let rawCorpus = corpora.general;
  if (profile.domain !== 'general' && corpora[profile.domain]) {
    rawCorpus = corpora[profile.domain];
  } else if (/light|optic|refract|reflect|force|motion|electric|circuit|energy|wave/i.test(lower)) {
    rawCorpus = corpora.physics;
  } else if (/atom|chem|reaction|acid|base|bond|mole|element|periodic/i.test(lower)) {
    rawCorpus = corpora.chemistry;
  } else if (/cell|bio|plant|photosynth|respir|gene|dna|organ|ecosys/i.test(lower)) {
    rawCorpus = corpora.biology;
  } else if (/math|equat|quadrat|area|angle|triangle|circle|algebra|calcul/i.test(lower)) {
    rawCorpus = corpora.mathematics;
  } else if (/hist|war|revolut|constitut|empire|treaty/i.test(lower)) {
    rawCorpus = corpora.history;
  } else if (/geog|continent|ocean|climate|tectonic|capital/i.test(lower)) {
    rawCorpus = corpora.geography;
  } else if (/comput|algorithm|code|data|binary|array|stack|queue/i.test(lower)) {
    rawCorpus = corpora.computer_science;
  }

  // Prioritize `[CONCEPT AREA: ...]` sections whose keywords best match the user's specific subtopic query
  const topicTokens = lower
    .replace(/\b(what|is|are|the|of|in|on|and|or|to|for|how|does|do|explain|define|describe|about|notes|quiz|chapter|class)\b/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  if (topicTokens.length > 0 && rawCorpus.includes('[CONCEPT AREA:')) {
    const blocks = rawCorpus
      .split(/(?=\[CONCEPT AREA:)/)
      .map((b) => b.trim())
      .filter(Boolean);
    blocks.sort((a, b) => {
      const aLower = a.toLowerCase();
      const bLower = b.toLowerCase();
      let scoreA = 0;
      let scoreB = 0;
      for (const tok of topicTokens) {
        const headerA = aLower.split('\n')[0] || '';
        const headerB = bLower.split('\n')[0] || '';
        if (headerA.includes(tok)) scoreA += 15;
        if (headerB.includes(tok)) scoreB += 15;
        const matchesA = aLower.split(tok).length - 1;
        const matchesB = bLower.split(tok).length - 1;
        scoreA += matchesA * 2;
        scoreB += matchesB * 2;
      }
      return scoreB - scoreA;
    });
    return blocks.join('\n\n');
  }

  return rawCorpus;
}

/**
 * FOUR INDEPENDENT SPECIALIZED PROMPT GENERATORS (Section 2, 3, 4, 5, 6)
 */
export function buildSpecializedQuizPrompts(params: {
  understanding: SourceUnderstanding;
  questionCount: number;
  difficulty: DifficultyLevel;
  questionType: QuizQuestionType;
  focusTopics?: string[];
}): {
  systemInstruction: string;
  prompt: string;
  subjectProfile: SubjectAssessmentProfile;
  blueprints: QuestionSlotBlueprint[];
} {
  const { understanding, questionCount, difficulty, questionType, focusTopics = [] } = params;
  const effectiveMaxCount = Math.min(
    questionCount,
    Math.max(1, understanding.maxSupportableItems || questionCount)
  );

  const subjectProfile = detectAcademicSubject(
    `${understanding.resolvedTopic} ${focusTopics.join(' ')}`,
    understanding.cleanKnowledgeDigest
  );

  const blueprints = planQuestionBlueprints({
    questionCount: effectiveMaxCount,
    questionType,
    difficulty,
    subjectProfile,
    hasFormulasOrNumbers:
      understanding.formulas.length > 0 ||
      /\d+\s*(?:m\/s|km|cm|kg|N|J|W|Hz|V|A|mol|°|%)/.test(understanding.cleanKnowledgeDigest)
  });

  const difficultySpecification =
    difficulty === 'Easy'
      ? `DIFFICULTY CALIBRATION — EASY:
- Focus on foundational recall (Remember), direct factual recognition, clear definitions, and straightforward single-step applications (Understand/Apply).
- Keep language direct, crisp, and accessible.`
      : difficulty === 'Hard'
      ? `DIFFICULTY CALIBRATION — HARD:
- Focus on multi-step calculations, complex real-world applications, interpreting unfamiliar scenarios, comparing closely related mechanisms, and deeper analytical reasoning (Apply/Analyze/Evaluate).
- Difficulty MUST come from genuine conceptual and analytical depth—NEVER from convoluted grammar, obscure trivia, or trick wording.`
      : `DIFFICULTY CALIBRATION — MEDIUM:
- Focus on conceptual relationships ("why" and "how"), moderate quantitative calculations, cause-and-effect dynamics, real-world applications, and analytical reasoning (Understand/Apply/Analyze).`;

  const sourceGroundingSpecification =
    understanding.mode === 'internet'
      ? `SOURCE GROUNDING (INTERNET RESEARCH):
- Use verified academic, scientific, textbook, and educational facts from the provided reference material and domain knowledge.
- Cross-check all formulas, constants, dates, and definitions. Never invent unverified claims.`
      : `SOURCE GROUNDING (WORKSPACE RESOURCES):
- Base EVERY question and answer strictly on the extracted educational concepts from the provided workspace materials.
- Do NOT invent concepts, dates, or formulas absent from the provided content.
- Do NOT ask meta-questions about document structure, titles, filenames, or chapter numbers.
- If the provided content genuinely supports fewer distinct concepts than ${effectiveMaxCount}, output only the supported verified questions rather than inventing filler.`;

  const zeroSourceAnnouncementRule = `=== ABSOLUTE RULE #1: ZERO SOURCE ANNOUNCEMENTS ===
Never introduce or frame any question, option, or explanation by mentioning where the content came from.
STRICTLY PROHIBITED phrases:
- "According to your uploaded notes..." / "According to your Study Master Guide..." / "According to the internet source..."
- "Based on your Study Master Guide..." / "Based on the following study material..." / "From Chapter 3 of your PDF..."
- "As mentioned in your workspace resources..." / "Your document explains that..." / "In the reference guide..."
Deliver the educational question directly.`;

  const diversityMandate = `=== ABSOLUTE RULE #2: ANTI-TEMPLATE & OPENING DIVERSITY ENGINE ===
NEVER use the same sentence template or opening phrase repeatedly!
- Do NOT start multiple questions with "Which of the following...", "Which concept corresponds to...", "Which statement is correct...", or "What is the correct definition of...".
- Use "Which of the following..." AT MOST ONCE in the entire quiz (or zero times).
- Vary sentence openings, cognitive styles, and contexts across every single question so the quiz reads like an examination paper written by an experienced subject teacher.`;

  const blueprintListing = blueprints
    .map(
      (b, idx) =>
        `  Q${idx + 1}: Style="${b.style}" | Bloom="${b.bloomLevel}" | Opening Pattern Hint: "${b.suggestedOpeningHint}"${
          typeof b.targetTruthValue === 'boolean'
            ? ` | Required Truth Value: ${b.targetTruthValue ? 'TRUE' : 'FALSE'}`
            : ''
        }`
    )
    .join('\n');

  let specializedSystemBody = '';

  if (questionType === 'MCQ') {
    specializedSystemBody = `=== SYSTEM 1: SPECIALIZED MULTIPLE-CHOICE (MCQ) ASSESSMENT ENGINE ===
You are designing a ${subjectProfile.label} Multiple-Choice Examination.
Every MCQ MUST contain:
- "question": A clear, naturally phrased educational question matching its assigned style and Bloom level.
- "questionType": The specific style tag (e.g., "direct_conceptual", "application", "scenario", "cause_effect", "numerical_calculation", "analytical", "comparison", "experimental_observation", "error_identification", "interpretation").
- "options": Exactly 4 distinct options [A, B, C, D].
- "correctAnswer": The exact verbatim string of the single correct option.
- "correctIndex": The 0-based index (0, 1, 2, or 3) of the correct option.
- "explanation": A concise teaching explanation proving why the correct answer is right and why common misconceptions fail.

MCQ OPTION & DISTRACTOR QUALITY RULES:
1. Exactly ONE option must be factually/mathematically true.
2. The 3 distractors MUST be plausible, subject-relevant misconceptions of similar length and grammatical form.
3. NEVER use "All of the above", "None of the above", "Both A and B", or absurd filler options.
4. For numerical questions, independently calculate the exact result with units and use realistic calculation-error results (e.g. forgetting to square a term, dividing instead of multiplying) as distractors.
5. Do NOT reference any unprovided chart, table, or diagram unless all necessary numbers/observations are explicitly stated in the question text.`;
  } else if (questionType === 'FillBlank') {
    specializedSystemBody = `=== SYSTEM 2: SPECIALIZED FILL-IN-THE-BLANKS RECALL ENGINE ===
You are designing a ${subjectProfile.label} Active-Recall Fill-in-the-Blanks Examination.
Do NOT generate blanks by deleting random words from paragraphs. Identify high-value terms, scientific concepts, units, formulas, or values first, then write an intentional sentence with a single clear blank ("_______").

Every Fill-in-the-Blank item MUST contain:
- "question": A complete, grammatically sound sentence containing "_______" where the key term/value belongs. NEVER start every item with "Complete the statement:". Vary your sentence structures across definitions, terminology, formulas, units/numbers, and cause-effect completions.
- "questionType": The specific style tag ("definition", "scientific_terminology", "formula_completion", "numerical_completion", "concept_completion", "historical_geographical", "sentence_completion").
- "correctAnswer": The primary expected answer (concise 1–4 word term, number, unit, or formula).
- "options": [correctAnswer] (single-element array containing the primary answer).
- "correctIndex": 0.
- "acceptedAnswers": Array of 2–5 valid equivalent answers (e.g., case variants, singular/plural forms like ["Mitochondrion", "Mitochondria"], standard symbols/units like ["Newton", "newton", "N"], or numeric formatting variants).
- "explanation": Concise explanation of why this term/value completes the principle.

STRICT FILL-IN-THE-BLANK RULES:
1. Never blank out stopwords ("is", "the", "and", "of", "in", "to").
2. Maintain enough context in the sentence that only ONE specific educational concept or value fits the blank unambiguously.`;
  } else if (questionType === 'MatchFollowing') {
    const targetPairsCount = difficulty === 'Hard' ? 5 : 4;
    specializedSystemBody = `=== SYSTEM 3: SPECIALIZED MATCH-THE-FOLLOWING ASSESSMENT ENGINE ===
You are designing ${subjectProfile.label} Match-the-Following exercises.
Each exercise is a genuine two-column matching table—NEVER an ordinary question with a matching heading.

Every Match-the-Following item MUST contain:
- "question": A clear, specific instruction describing the relationship being matched (e.g., "Match each cellular organelle in Column A with its primary biological function in Column B."). Vary the instruction across items.
- "questionType": The specific matching style ("term_definition", "scientist_discovery", "formula_application", "cause_effect", "process_result", "country_capital", "structure_function", "event_date").
- "pairs": An array of ${targetPairsCount} distinct objects: [{ "id": "p1", "left": "Column A item (concise term/formula/cause/structure, 1-6 words)", "right": "Column B match (corresponding definition/application/effect/function, 3-16 words)" }, ...].
- "options": [].
- "correctIndex": 0.
- "explanation": A concise summary explaining the verified 1-to-1 pairings.

STRICT MATCHING RULES:
1. Every item in Column A ("left") must have EXACTLY ONE unambiguous match in Column B ("right").
2. Never repeat the Column A term inside its Column B description.
3. No two exercises in the same quiz may reuse the exact same set of pairs.`;
  } else {
    specializedSystemBody = `=== SYSTEM 4: SPECIALIZED TRUE-OR-FALSE CONCEPTUAL VERIFICATION ENGINE ===
You are designing a ${subjectProfile.label} True-or-False Examination.
Every True/False item must be a clear, standalone declarative statement testing whether a student can distinguish accurate knowledge from a specific misconception.

Every True/False item MUST contain:
- "question": A clean declarative statement WITHOUT a "True or False:" prefix and WITHOUT a "Term: definition" colon format. (Example: "Sound waves can propagate through a complete vacuum." or "Increasing the resistance of a circuit at constant voltage decreases the electric current.")
- "questionType": The specific style tag ("direct_factual", "scientific_understanding", "conceptual", "mathematical", "cause_effect", "historical_geographical", "application_observation").
- "options": ["True", "False"].
- "correctAnswer": "True" or "False" (MUST match the assigned Required Truth Value in the blueprint!).
- "correctIndex": 0 if True, 1 if False.
- "explanation": Concise explanation. For FALSE statements, explicitly identify the factual error in the statement and state the true scientific/historical/mathematical fact!

STRICT TRUE/FALSE RULES:
1. Do NOT create False statements by lazily inserting the word "not" or "plays no role" into a true sentence. Instead, substitute a realistic misconception (e.g., swapping rarer/denser medium, mitosis/meiosis, 180° vs 360° for a quadrilateral, arteries vs veins).
2. Avoid vague absolutes ("always", "never", "only") unless testing a genuine law or boundary condition (e.g., "Evaporation occurs only at the boiling point of a liquid.").
3. Follow the exact Required Truth Value assigned to each question slot in the blueprint so the quiz has a balanced, non-alternating distribution of True and False statements.`;
  }

  const focusDirective =
    focusTopics.length > 0 ? `Priority Subtopics: ${focusTopics.join(', ')}.` : '';

  const systemInstruction = `You are a Senior Educational Assessment Architect and Examination Designer for ${subjectProfile.label}.

${zeroSourceAnnouncementRule}

${diversityMandate}

${specializedSystemBody}

${subjectProfile.subjectSpecificInstructions}

${difficultySpecification}

${sourceGroundingSpecification}

=== PER-QUESTION COGNITIVE & STYLE BLUEPRINT ===
Follow this slot-by-slot blueprint to guarantee structural variety, cognitive depth, and non-repetitive phrasing:
${blueprintListing}

=== MANDATORY PRE-OUTPUT VERIFICATION ===
Before outputting JSON, verify every question:
1. No two questions test the exact same fact or share a repetitive opening phrase.
2. Every calculation and unit is independently verified.
3. "correctAnswer" and "correctIndex" are 100% consistent with "explanation".
4. Zero source announcements ("According to...", "From Chapter...", filenames) appear anywhere.

${focusDirective}

Return strictly valid JSON matching the schema.`;

  const supplementalInternetCorpus =
    understanding.mode === 'internet'
      ? getAuthoritativeInternetSubjectCorpus(understanding.resolvedTopic)
      : '';

  const combinedDigest = [
    understanding.cleanKnowledgeDigest,
    supplementalInternetCorpus
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 28000);

  const knowledgeContent = combinedDigest
    ? `Reference Educational Subject Matter (${subjectProfile.label}):\n${combinedDigest}`
    : `Target Subject / Learning Objective (${subjectProfile.label}): ${understanding.resolvedTopic}`;

  const prompt = `${knowledgeContent}

Generate up to ${effectiveMaxCount} verified "${difficulty}" difficulty ${questionType} questions on "${understanding.resolvedTopic}" following the Per-Question Cognitive & Style Blueprint. Ensure natural, varied teacher-written phrasing with ZERO repetitive templates and ZERO source narration.`;

  return {
    systemInstruction,
    prompt,
    subjectProfile,
    blueprints
  };
}

/**
 * FOUR SPECIALIZED DETERMINISTIC GROUNDED SYNTHESIZERS
 * Used when generating grounded questions directly from extracted source concepts
 * so that even without an active LLM call, questions exhibit genuine style diversity,
 * varied openings, accurate distractors, and zero template repetition.
 */
export function synthesizeDiverseGroundedQuiz(params: {
  understanding: SourceUnderstanding;
  questionCount: number;
  difficulty: DifficultyLevel;
  questionType: QuizQuestionType;
  cleanSourceAnnouncements: (text: string, internalNames?: string[]) => string;
}): QuizQuestionPayload[] {
  const {
    understanding,
    questionCount,
    difficulty,
    questionType,
    cleanSourceAnnouncements
  } = params;

  const internalNames = understanding.internalProvenance.map((p) => p.label);
  const subjectProfile = detectAcademicSubject(
    understanding.resolvedTopic,
    understanding.cleanKnowledgeDigest
  );

  // Clean and filter extracted concepts so no preposition-started sentence fragments leak as "terms"
  const INVALID_LEADING_TERM_WORD =
    /^(?:during|when|while|if|because|although|since|after|before|through|under|between|within|without|according|based|from|in|on|at|by|for|with|to|as|there|here|this|that|these|those|it|they|we|you)\b/i;

  const usableConcepts: ExtractedConcept[] = [];
  const seenTerms = new Set<string>();

  for (const c of understanding.extractedConcepts) {
    let term = cleanSourceAnnouncements(c.term, internalNames)
      .replace(/^(?:The|An|A)\s+/i, '')
      .replace(/[,.;:]+$/, '')
      .trim();
    const detail = cleanSourceAnnouncements(c.detail, internalNames)
      .replace(/[.]+$/, '')
      .trim();

    if (!term || !detail || detail.length < 10) continue;

    // Repair fragment terms by extracting a clean noun phrase from the sentence if needed
    if (INVALID_LEADING_TERM_WORD.test(term) || term.split(/\s+/).length > 6) {
      const nounMatch = detail.match(
        /\b([A-Z][a-z]+(?:\s+[A-Za-z]+){0,2}|\b(?:photosynthesis|respiration|transpiration|evaporation|condensation|mitochondria|chloroplast|osmosis|diffusion|refraction|reflection|inertia|momentum|friction|acceleration|velocity|current|resistance|voltage|catalyst|oxidation|reduction|mitosis|meiosis|gravity|density|pressure|wavelength|frequency)\b)/i
      );
      if (nounMatch) {
        term = nounMatch[1].trim();
      } else {
        continue;
      }
    }

    term = term.charAt(0).toUpperCase() + term.slice(1);
    const key = `${term.toLowerCase()}::${detail.toLowerCase().slice(0, 45)}`;
    if (!seenTerms.has(key)) {
      seenTerms.add(key);
      usableConcepts.push({
        ...c,
        term,
        detail
      });
    }
  }

  if (usableConcepts.length === 0) return [];

  const desiredBlueprintCount =
    understanding.mode === 'internet'
      ? questionType === 'MatchFollowing'
        ? questionCount + 2
        : Math.min(usableConcepts.length, Math.max(questionCount + 5, Math.ceil(questionCount * 1.25)))
      : Math.min(questionCount, usableConcepts.length);

  const blueprints = planQuestionBlueprints({
    questionCount: Math.max(1, desiredBlueprintCount),
    questionType,
    difficulty,
    subjectProfile,
    hasFormulasOrNumbers: understanding.formulas.length > 0
  });

  if (questionType === 'MCQ') {
    return synthesizeDiverseMcqs(usableConcepts, blueprints, difficulty, internalNames);
  }
  if (questionType === 'FillBlank') {
    return synthesizeDiverseFillBlanks(usableConcepts, blueprints, difficulty);
  }
  if (questionType === 'MatchFollowing') {
    return synthesizeDiverseMatching(usableConcepts, blueprints, difficulty, understanding.resolvedTopic);
  }
  return synthesizeDiverseTrueFalse(usableConcepts, blueprints, difficulty);
}

function normalizePhraseForAnswer(detail: string): string {
  let d = detail.trim().replace(/[.]+$/, '');
  d = d.replace(/^(?:is\s+defined\s+as|refers\s+to|means|represents|is\s+the\s+process\s+of|is\s+a|is\s+an|is|are|states\s+that|occurs\s+when)\s+/i, '');
  if (d) {
    d = d.charAt(0).toUpperCase() + d.slice(1);
  }
  return d;
}

function synthesizeDiverseMcqs(
  concepts: ExtractedConcept[],
  blueprints: QuestionSlotBlueprint[],
  difficulty: DifficultyLevel,
  internalNames: string[]
): QuizQuestionPayload[] {
  const results: QuizQuestionPayload[] = [];
  const cap = Math.min(blueprints.length, concepts.length);

  for (let i = 0; i < cap; i++) {
    const c = concepts[i];
    const bp = blueprints[i];
    const cleanTerm = c.term;
    const cleanProp = normalizePhraseForAnswer(c.detail);

    // Determine whether this question asks for the mechanism/explanation (options = descriptions)
    // or asks for the concept/quantity/cause (options = terms), alternating to keep cognitive variety high
    const useDescriptionAsOptions = i % 2 === 0 && concepts.length >= 4;

    let question = '';
    let correctOption = '';
    let distractorOptions: string[] = [];

    if (useDescriptionAsOptions) {
      correctOption = cleanProp.slice(0, 145);
      distractorOptions = concepts
        .filter((_, idx) => idx !== i)
        .map((other) => normalizePhraseForAnswer(other.detail).slice(0, 145))
        .filter(
          (d) =>
            d.length >= 10 &&
            d.toLowerCase() !== correctOption.toLowerCase()
        );

      // Build varied question stems asking about cleanTerm using the blueprint's style
      if (c.kind === 'formula') {
        const formulaStems = [
          `What physical or mathematical relationship is expressed by ${cleanTerm}?`,
          `How is the equation ${cleanTerm} interpreted in problem solving?`,
          `When applying ${cleanTerm}, what principle is being quantified?`
        ];
        question = formulaStems[i % formulaStems.length];
      } else {
        switch (bp.style as McqQuestionStyle) {
          case 'direct_conceptual':
            question =
              i % 3 === 0
                ? `What is the primary role or meaning of ${cleanTerm}?`
                : i % 3 === 1
                ? `How does ${cleanTerm} function within ${c.topicLabel}?`
                : `Why is ${cleanTerm} fundamental in ${c.topicLabel}?`;
            break;
          case 'application':
            question = `When applying the concept of ${cleanTerm} to a real-world system, what behavior is observed?`;
            break;
          case 'scenario':
            question = `A student investigates ${cleanTerm} during a study session on ${c.topicLabel}. What key relationship will the student observe?`;
            break;
          case 'cause_effect':
            question = `What direct outcome or mechanism is governed by ${cleanTerm}?`;
            break;
          case 'analytical':
            question = `What underlying principle explains how ${cleanTerm} operates?`;
            break;
          case 'comparison': {
            const contrastPeer = concepts[(i + 1) % concepts.length]?.term || 'related processes';
            question = `When contrasting ${cleanTerm} with ${contrastPeer}, what specifically characterizes ${cleanTerm}?`;
            break;
          }
          case 'experimental_observation':
            question = `During a controlled investigation of ${cleanTerm}, which observation or principle is verified?`;
            break;
          case 'error_identification':
            question = `A learner misunderstands ${cleanTerm}. Which explanation accurately corrects the learner's understanding of ${cleanTerm}?`;
            break;
          default:
            question = `How is ${cleanTerm} characterized in ${c.topicLabel}?`;
            break;
        }
      }
    } else {
      // Options are distinct terms/concepts/formulas
      correctOption = cleanTerm;
      distractorOptions = Array.from(
        new Set(
          concepts
            .filter((_, idx) => idx !== i)
            .map((other) => other.term)
            .filter((t) => t.toLowerCase() !== cleanTerm.toLowerCase())
        )
      );

      const fallbackDistractorPool = [
        `Inverse condition of ${concepts[(i + 1) % concepts.length]?.term || cleanTerm}`,
        `Equilibrium boundary of ${c.topicLabel || cleanTerm}`,
        `Reciprocal rate of ${cleanTerm}`,
        `Secondary phase of ${c.topicLabel || 'the system'}`
      ];
      for (const cand of fallbackDistractorPool) {
        if (distractorOptions.length >= 3) break;
        if (
          cand.toLowerCase() !== cleanTerm.toLowerCase() &&
          !distractorOptions.some((d) => d.toLowerCase() === cand.toLowerCase())
        ) {
          distractorOptions.push(cand);
        }
      }

      const lowerProp = cleanProp.charAt(0).toLowerCase() + cleanProp.slice(1);
      const templates = [
        `What accounts for ${lowerProp}?`,
        `A student observes a phenomenon involving ${lowerProp}. What concept explains this observation?`,
        `During an investigation of ${c.topicLabel}, a system exhibits ${lowerProp}. Identify the governing principle or structure.`,
        `Why or through which mechanism does a system undergo ${lowerProp}?`,
        `Consider a situation characterized by ${lowerProp}. What term defines this?`,
        `How do scientists classify the process or quantity described by ${lowerProp}?`,
        `In an experiment demonstrating ${lowerProp}, what is being tested?`,
        `What is directly responsible for ${lowerProp}?`
      ];
      question = templates[i % templates.length];
    }

    const uniqueDistractors = Array.from(new Set(distractorOptions)).slice(0, 3);
    if (uniqueDistractors.length < 3) continue;

    const rawOptions = [correctOption, ...uniqueDistractors];
    const shift = (i * 3 + 1) % 4;
    const rotated = rawOptions.map((_, idx) => rawOptions[(idx - shift + 4) % 4]);
    const cIdx = rotated.indexOf(correctOption);

    results.push({
      id: `grounded-mcq-${Date.now()}-${i}`,
      question,
      options: rotated,
      correctIndex: cIdx >= 0 ? cIdx : 0,
      correctAnswer: correctOption,
      explanation: `${cleanTerm}: ${cleanProp}.`,
      difficulty,
      type: 'MCQ',
      questionType: bp.style,
      topic: c.topicLabel
    });
  }

  return enforceOpeningDiversityAcrossQuiz(results);
}

function synthesizeDiverseFillBlanks(
  concepts: ExtractedConcept[],
  blueprints: QuestionSlotBlueprint[],
  difficulty: DifficultyLevel
): QuizQuestionPayload[] {
  const results: QuizQuestionPayload[] = [];
  const cap = Math.min(blueprints.length, concepts.length);

  for (let i = 0; i < cap; i++) {
    const c = concepts[i];
    const bp = blueprints[i];
    const cleanTerm = c.term;
    const cleanProp = normalizePhraseForAnswer(c.detail);
    const lowerProp = cleanProp.charAt(0).toLowerCase() + cleanProp.slice(1);

    const escaped = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const termInDetail = new RegExp(`\\b${escaped}\\b`, 'i').test(cleanProp);

    let question = '';
    if (termInDetail) {
      const masked = cleanProp.replace(new RegExp(`\\b${escaped}\\b`, 'i'), '_______');
      question = `${masked.charAt(0).toUpperCase() + masked.slice(1)}.`;
    } else {
      const sentenceVariants = [
        `The concept or structure defined by ${lowerProp} is known as _______.`,
        `In ${c.topicLabel}, _______ refers to ${lowerProp}.`,
        `When studying ${c.topicLabel}, the term _______ describes ${lowerProp}.`,
        `The phenomenon characterized by ${lowerProp} is called _______.`,
        `_______ is the principle or structure responsible for ${lowerProp}.`,
        `Scientists use the term _______ to denote ${lowerProp}.`,
        `During processes in ${c.topicLabel}, _______ accounts for ${lowerProp}.`,
        `A key principle of ${c.topicLabel} is _______, which involves ${lowerProp}.`
      ];
      question = sentenceVariants[i % sentenceVariants.length];
    }

    const acceptedAnswers = expandFillBlankAcceptedAnswers(cleanTerm);

    results.push({
      id: `grounded-fb-${Date.now()}-${i}`,
      question,
      options: [cleanTerm],
      correctIndex: 0,
      correctAnswer: cleanTerm,
      acceptedAnswers,
      explanation: `${cleanTerm} accurately completes this statement: ${cleanProp}.`,
      difficulty,
      type: 'FillBlank',
      questionType: bp.style,
      topic: c.topicLabel
    });
  }

  return enforceOpeningDiversityAcrossQuiz(results);
}

function synthesizeDiverseMatching(
  concepts: ExtractedConcept[],
  blueprints: QuestionSlotBlueprint[],
  difficulty: DifficultyLevel,
  resolvedTopic: string
): QuizQuestionPayload[] {
  const results: QuizQuestionPayload[] = [];
  if (concepts.length === 0) return results;
  const workingConcepts: ExtractedConcept[] =
    concepts.length >= 2
      ? concepts
      : [
          concepts[0],
          {
            term: `${concepts[0].topicLabel || resolvedTopic} Mechanism`,
            detail: `governs the primary functional outcome associated with ${concepts[0].term}`,
            kind: 'mechanism',
            topicLabel: concepts[0].topicLabel || resolvedTopic
          }
        ];

  const pairsPerQuestion = Math.min(workingConcepts.length, difficulty === 'Hard' ? 5 : 4);
  const maxExercises = Math.min(
    blueprints.length,
    Math.max(1, workingConcepts.length >= 6 ? blueprints.length : Math.ceil(workingConcepts.length / 2))
  );

  const promptTemplates = [
    `Match each core concept in Column A with its corresponding definition or mechanism in Column B.`,
    `Pair each term or formula from ${resolvedTopic} with the statement that accurately describes its role.`,
    `Connect each principle or structure in Column A to its verified outcome or function in Column B.`,
    `Match each scientific or academic item on the left with its distinguishing characteristic on the right.`,
    `Pair each foundational concept in Column A with its accurate explanation in Column B.`,
    `Associate each key process or law with the property that defines it.`,
    `Align each domain term in Column A with its corresponding description in Column B.`
  ];

  for (let i = 0; i < maxExercises; i++) {
    const bp = blueprints[i];
    const pairs: QuizMatchPair[] = [];
    const usedLeft = new Set<string>();
    const usedRight = new Set<string>();
    const step = (i % 2 === 0) ? 1 : 2;

    for (let offset = 0; offset < workingConcepts.length && pairs.length < pairsPerQuestion; offset++) {
      const item = workingConcepts[(i * 3 + offset * step) % workingConcepts.length];
      const left = item.term.slice(0, 48).trim();
      // Remove any accidental repetition of the left term from the right definition so matching isn't given away
      const escapedLeft = left.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let right = normalizePhraseForAnswer(item.detail)
        .replace(new RegExp(`^${escapedLeft}\\s+(?:is|are|refers\\s+to|means)\\s+`, 'i'), '')
        .slice(0, 125)
        .trim();
      if (right) {
        right = right.charAt(0).toUpperCase() + right.slice(1);
      }

      const lNorm = left.toLowerCase();
      const rNorm = right.toLowerCase();
      if (!left || !right || lNorm === rNorm || usedLeft.has(lNorm) || usedRight.has(rNorm)) {
        continue;
      }
      usedLeft.add(lNorm);
      usedRight.add(rNorm);
      pairs.push({
        id: `pair-${i}-${pairs.length + 1}`,
        left,
        right
      });
    }

    if (pairs.length < 2) continue;

    results.push({
      id: `grounded-match-${Date.now()}-${i}`,
      question: `${promptTemplates[i % promptTemplates.length]} (Set ${i + 1})`,
      options: [],
      pairs,
      correctIndex: 0,
      explanation: pairs.map((p) => `${p.left} → ${p.right}`).join('; '),
      difficulty,
      type: 'MatchFollowing',
      questionType: bp.style,
      topic: concepts[i % concepts.length]?.topicLabel || resolvedTopic
    });
  }

  return results;
}

function synthesizeDiverseTrueFalse(
  concepts: ExtractedConcept[],
  blueprints: QuestionSlotBlueprint[],
  difficulty: DifficultyLevel
): QuizQuestionPayload[] {
  const results: QuizQuestionPayload[] = [];
  const cap = Math.min(blueprints.length, concepts.length);
  const truthSchedule = buildBalancedNonAlternatingTruthSchedule(cap);

  const usedSiblingIndices = new Set<number>();

  for (let i = 0; i < cap; i++) {
    const c = concepts[i];
    const bp = blueprints[i];
    const isTrue = typeof bp.targetTruthValue === 'boolean' ? bp.targetTruthValue : truthSchedule[i];
    const cleanTerm = c.term;
    const cleanProp = normalizePhraseForAnswer(c.detail);
    const lowerProp = cleanProp.charAt(0).toLowerCase() + cleanProp.slice(1);

    if (isTrue) {
      const trueTemplates = [
        `${cleanTerm} ${/^(is|are|has|have|produces|converts|generates|causes|bends|reflects|occurs|states)\b/i.test(c.detail) ? c.detail.trim().replace(/[.]+$/, '') : `is characterized by ${lowerProp}`}.`,
        `In ${c.topicLabel}, ${cleanTerm.charAt(0).toLowerCase() + cleanTerm.slice(1)} refers to ${lowerProp}.`,
        `A defining property of ${cleanTerm.charAt(0).toLowerCase() + cleanTerm.slice(1)} is ${lowerProp}.`,
        `During processes involving ${c.topicLabel}, ${cleanTerm.charAt(0).toLowerCase() + cleanTerm.slice(1)} accounts for ${lowerProp}.`
      ];
      const statement = trueTemplates[i % trueTemplates.length];
      results.push({
        id: `grounded-tf-${Date.now()}-${i}`,
        question: statement,
        options: ['True', 'False'],
        correctIndex: 0,
        correctAnswer: 'True',
        explanation: `True. ${cleanTerm} is accurately described as ${lowerProp}.`,
        difficulty,
        type: 'TF',
        questionType: bp.style,
        topic: c.topicLabel
      });
    } else {
      // Construct an educationally meaningful FALSE misconception by pairing with a DISTINCT unused sibling concept's property
      let sibling: ExtractedConcept | undefined;
      for (let step = 1; step < concepts.length; step++) {
        const candidateIdx = (i + step * 2 + 1) % concepts.length;
        if (candidateIdx === i || usedSiblingIndices.has(candidateIdx)) continue;
        const candidate = concepts[candidateIdx];
        if (
          candidate.term.toLowerCase() !== cleanTerm.toLowerCase() &&
          normalizePhraseForAnswer(candidate.detail).toLowerCase() !== cleanProp.toLowerCase()
        ) {
          usedSiblingIndices.add(candidateIdx);
          sibling = candidate;
          break;
        }
      }
      if (!sibling) {
        const fallbackIdx = (i + 1) % concepts.length;
        sibling = concepts[fallbackIdx];
      }

      const siblingProp = sibling ? normalizePhraseForAnswer(sibling.detail) : '';
      const lowerSiblingProp = siblingProp ? siblingProp.charAt(0).toLowerCase() + siblingProp.slice(1) : '';

      let falseStatement = '';
      let explanation = '';

      if (sibling && lowerSiblingProp && sibling.term.toLowerCase() !== cleanTerm.toLowerCase()) {
        const falseTemplates = [
          `${cleanTerm} is the process or quantity defined by ${lowerSiblingProp}.`,
          `In ${c.topicLabel}, ${cleanTerm.charAt(0).toLowerCase() + cleanTerm.slice(1)} functions to ${lowerSiblingProp}.`,
          `The primary characteristic of ${cleanTerm.charAt(0).toLowerCase() + cleanTerm.slice(1)} is ${lowerSiblingProp}.`,
          `Scientists define ${cleanTerm.charAt(0).toLowerCase() + cleanTerm.slice(1)} as ${lowerSiblingProp}.`
        ];
        falseStatement = falseTemplates[i % falseTemplates.length];
        explanation = `False. That description applies to ${sibling.term} (${lowerSiblingProp}), whereas ${cleanTerm} refers to ${lowerProp}.`;
      } else {
        falseStatement = `${cleanTerm} decreases whenever ${lowerProp} reaches its maximum state under all conditions.`;
        explanation = `False. ${cleanTerm} is actually characterized by ${lowerProp}.`;
      }

      results.push({
        id: `grounded-tf-${Date.now()}-${i}`,
        question: falseStatement,
        options: ['True', 'False'],
        correctIndex: 1,
        correctAnswer: 'False',
        explanation,
        difficulty,
        type: 'TF',
        questionType: bp.style,
        topic: c.topicLabel
      });
    }
  }

  return enforceOpeningDiversityAcrossQuiz(results);
}
