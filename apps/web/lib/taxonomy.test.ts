import { describe, expect, it } from 'vitest';
import * as core from '@mr/core';
import * as web from './taxonomy';

/**
 * The panel's copy of the closed lists agrees with the one the classifier, the
 * API and the database use. A value added there and not here would reach the
 * screen as a bare key; a value here and not there would be offered and then
 * refused by the API.
 */
describe('the panel’s taxonomy is the core taxonomy', () => {
  it('has the same topics, sectors, licences and languages, in the same order', () => {
    expect([...web.TOPICS]).toEqual([...core.topicSchema.options]);
    expect([...web.SECTORS]).toEqual([...core.SECTORS]);
    expect([...web.LICENSES]).toEqual([...core.LICENSES]);
    expect([...web.LANGUAGES]).toEqual([...core.LANGUAGES]);
  });

  it('labels every value the way the core does', () => {
    expect(web.TOPIC_LABELS_TR).toEqual(core.TOPIC_LABELS_TR);
    expect(web.SECTOR_LABELS_TR).toEqual(core.SECTOR_LABELS_TR);
    expect(web.LICENSE_LABELS_TR).toEqual(core.LICENSE_LABELS_TR);
    expect(web.LICENSE_REGULATOR_TR).toEqual(core.LICENSE_REGULATOR_TR);
    expect(web.LANGUAGE_LABELS_TR).toEqual(core.LANGUAGE_LABELS_TR);
  });

  it('has a short form for every chip and puts every licence in exactly one group', () => {
    expect(Object.keys(web.LICENSE_SHORT_TR).sort()).toEqual([...web.LICENSES].sort());
    expect(Object.keys(web.SECTOR_SHORT_TR).sort()).toEqual([...web.SECTORS].sort());
    expect(web.LICENSE_GROUPS.flatMap((g) => g.licenses).sort()).toEqual([...web.LICENSES].sort());
  });
});
