import { describe, expect, it } from 'vitest';
import {
  ALLOWABLE_STATES_BY_ROLE,
  VitaWorkflowStateMachine,
} from '../../server/intake/vitaWorkflowStateMachine';

describe('VITA workflow role gates', () => {
  it('uses the live identity role names', () => {
    expect(ALLOWABLE_STATES_BY_ROLE.vita_preparer).toBeDefined();
    expect(ALLOWABLE_STATES_BY_ROLE.vita_quality_reviewer).toBeDefined();
    expect(ALLOWABLE_STATES_BY_ROLE.preparer).toBeUndefined();
    expect(ALLOWABLE_STATES_BY_ROLE.reviewer).toBeUndefined();
  });

  it('allows a volunteer preparer to enter preparation but not final filing', () => {
    const machine = new VitaWorkflowStateMachine();
    expect(
      machine.canTransitionTo('prep_preparing', 'vita_preparer'),
    ).toBe(true);
    expect(machine.canTransitionTo('file_efiled', 'vita_preparer')).toBe(
      false,
    );
  });

  it('allows a quality reviewer to review and file', () => {
    const machine = new VitaWorkflowStateMachine();
    expect(
      machine.canTransitionTo('review_reviewing', 'vita_quality_reviewer'),
    ).toBe(true);
    expect(
      machine.canTransitionTo('file_ready_to_file', 'vita_quality_reviewer'),
    ).toBe(true);
  });

  it('fails closed for unknown or retired role labels', () => {
    const machine = new VitaWorkflowStateMachine();
    expect(machine.canTransitionTo('file_accepted', 'reviewer')).toBe(false);
    expect(machine.canTransitionTo('file_accepted', 'unknown_role')).toBe(
      false,
    );
  });
});
