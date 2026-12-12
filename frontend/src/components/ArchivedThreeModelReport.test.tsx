import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ArchivedThreeModelReport from './ArchivedThreeModelReport';
import report from '../data/archivedModelReport.json';
it('renders both archived model evaluations and their third-stage report', () => {
  const html = renderToStaticMarkup(<ArchivedThreeModelReport />);
  for (const s of ['804 image chips','199,801 evaluation rows','99.77%','86.20%','Joint prediction: unavailable.','Export two-source report','trained weights unavailable','ML predictions disabled']) expect(html).toContain(s);
  expect(html).not.toContain('Report withheld');
  expect(report.joint_confidence).toBeNull();
  expect(report.paired_evidence).toBe(false);
});
