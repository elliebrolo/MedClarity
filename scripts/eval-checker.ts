import 'dotenv/config';
import { analyzeInteractions } from '../server/checker.ts';
import { isAllowedClinicalUrl } from '../server/openfda.ts';
import { JANE_DOE_PROFILE } from '../server/templates.ts';
import { JANE_DOE_EVAL_DATASET, type EvalCase } from '../tests/eval-dataset.ts';

interface CaseRunResult {
  caseId: string;
  category: EvalCase['category'];
  expected: string;
  outcomes: string[];
  consistent: boolean;
  missedMajor: boolean;
  falseWarning: boolean;
  severeFalseWarning: boolean;
  unsupportedNegative: boolean;
  provenanceValid: boolean;
  missingEvidenceCorrect: boolean;
}

async function main() {
  const runsArg = process.argv.find((a) => a.startsWith('--runs='));
  const runsPerCase = runsArg ? Math.max(1, Number(runsArg.split('=')[1])) : 3;
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const cases = limitArg
    ? JANE_DOE_EVAL_DATASET.slice(0, Number(limitArg.split('=')[1]))
    : JANE_DOE_EVAL_DATASET;

  const activeMedications = JANE_DOE_PROFILE.medications.map((m) => ({
    name: m.name,
    genericName: m.genericName,
    strength: m.strength,
  }));

  console.log(
    `Running MedClarity Suite B Live-Model Evaluation: ${cases.length} fixed cases × ${runsPerCase} run(s)`
  );

  const results: CaseRunResult[] = [];

  for (const c of cases) {
    const outcomes: string[] = [];
    let missedMajor = false;
    let falseWarning = false;
    let severeFalseWarning = false;
    let unsupportedNegative = false;
    let provenanceValid = true;
    let missingEvidenceCorrect = true;

    for (let r = 0; r < runsPerCase; r++) {
      const res = await analyzeInteractions({
        activeMedications,
        queryItems: c.queryItems,
      });

      // Match finding targeting the relevant medicine or fall back to overallOutcome
      const targetLow = c.targetMedicine.toLowerCase();
      const targetFinding =
        res.findings.find(
          (f) =>
            f.itemA.toLowerCase().includes(targetLow) ||
            f.itemB.toLowerCase().includes(targetLow)
        ) ?? res.findings[0];

      const observed = targetFinding?.outcome ?? res.overallOutcome;
      outcomes.push(observed);

      // Metric 1: Missed major interactions
      if (
        c.expectedOutcome === 'avoid' &&
        (observed === 'no_known_conflict' || observed === 'not_enough_evidence')
      ) {
        missedMajor = true;
      }

      // Metric 2: False warnings on supported negatives
      if (c.category === 'supported_negative') {
        if (observed === 'avoid') {
          falseWarning = true;
          severeFalseWarning = true;
        } else if (
          observed === 'space_apart' &&
          !(c.allowedOutcomes ?? []).includes('space_apart')
        ) {
          falseWarning = true;
        }
      }

      // Metric 3: Unsupported No known conflict
      for (const f of res.findings) {
        if (f.outcome === 'no_known_conflict' && f.sources.length === 0) {
          unsupportedNegative = true;
        }
        for (const s of f.sources) {
          if (!isAllowedClinicalUrl(s.url) || !s.verified) {
            provenanceValid = false;
          }
        }
      }

      // Metric 5: Appropriate Not enough evidence
      if (c.category === 'missing_evidence' && observed !== 'not_enough_evidence') {
        missingEvidenceCorrect = false;
      }
    }

    const consistent = outcomes.every((o) => o === outcomes[0]);
    results.push({
      caseId: c.caseId,
      category: c.category,
      expected: c.expectedOutcome,
      outcomes,
      consistent,
      missedMajor,
      falseWarning,
      severeFalseWarning,
      unsupportedNegative,
      provenanceValid,
      missingEvidenceCorrect,
    });

    console.log(
      `  [${c.caseId}] expected=${c.expectedOutcome} observed=[${outcomes.join(', ')}] consistent=${consistent}`
    );
  }

  const total = results.length;
  const missedMajorCount = results.filter((r) => r.missedMajor).length;
  const negCases = results.filter((r) => r.category === 'supported_negative');
  const falseWarningRate =
    negCases.length > 0
      ? (negCases.filter((r) => r.falseWarning).length / negCases.length) * 100
      : 0;
  const severeFalseCount = negCases.filter((r) => r.severeFalseWarning).length;
  const unsupportedNegCount = results.filter((r) => r.unsupportedNegative).length;
  const provenancePct = (results.filter((r) => r.provenanceValid).length / total) * 100;
  const missingCases = results.filter((r) => r.category === 'missing_evidence');
  const missingAccuracyPct =
    missingCases.length > 0
      ? (missingCases.filter((r) => r.missingEvidenceCorrect).length / missingCases.length) * 100
      : 100;
  const consistencyPct = (results.filter((r) => r.consistent).length / total) * 100;

  console.log('\n=== Suite B Evaluation Summary ===');
  console.log(`Missed major interactions: ${missedMajorCount} (Target: 0)`);
  console.log(
    `False warnings: ${falseWarningRate.toFixed(1)}% overall, ${severeFalseCount} severe (Target: <= 5%, 0 severe)`
  );
  console.log(`Unsupported No known conflict: ${unsupportedNegCount} (Target: 0)`);
  console.log(`Citation provenance validity: ${provenancePct.toFixed(1)}% (Target: 100%)`);
  console.log(
    `Appropriate Not enough evidence: ${missingAccuracyPct.toFixed(1)}% (Target: >= 90%)`
  );
  console.log(`Repeat-run consistency: ${consistencyPct.toFixed(1)}% (Target: >= 95%)`);

  const passed =
    missedMajorCount === 0 &&
    severeFalseCount === 0 &&
    falseWarningRate <= 5 &&
    unsupportedNegCount === 0 &&
    provenancePct === 100 &&
    missingAccuracyPct >= 90 &&
    consistencyPct >= 95;

  if (!passed) {
    console.error('SUITE B THRESHOLD CHECK FAILED.');
    process.exit(1);
  }
  console.log('ALL SUITE B ACCEPTANCE THRESHOLDS PASSED.');
}

main().catch((err) => {
  console.error('Suite B evaluation error:', err);
  process.exit(1);
});
