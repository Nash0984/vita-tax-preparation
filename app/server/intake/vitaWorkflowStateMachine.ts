/**
 * VITA Workflow State Machine
 *
 * Matches GetYourRefund's 22-state workflow across 4 stages:
 * - intake: Client completing initial information
 * - prep: Volunteer preparing the return
 * - review: Quality review and signature collection
 * - file: Filing and acceptance tracking
 *
 * Integrated with JAWN's multi-benefit platform architecture.
 */

// All 22 workflow states matching GetYourRefund exactly
export const VITA_WORKFLOW_STATES = [
  // Stage: Intake (8 states)
  'intake_before_consent',
  'intake_in_progress',
  'intake_needs_doc_help',
  'intake_info_requested',
  'intake_greeter_info_requested',
  'intake_ready',
  'intake_reviewing',
  'intake_ready_for_call',

  // Stage: Prep (3 states)
  'prep_ready_for_prep',
  'prep_preparing',
  'prep_info_requested',

  // Stage: Review (5 states)
  'review_ready_for_qr',
  'review_reviewing',
  'review_ready_for_call',
  'review_signature_requested',
  'review_info_requested',

  // Stage: File (6 states)
  'file_ready_to_file',
  'file_efiled',
  'file_mailed',
  'file_rejected',
  'file_accepted',
  'file_not_filing',
] as const;

export type VitaWorkflowState = (typeof VITA_WORKFLOW_STATES)[number];

// Stage groupings (22 states total: 8 + 3 + 5 + 6)
export const STATES_BY_STAGE: Record<string, VitaWorkflowState[]> = {
  intake: [
    'intake_before_consent',
    'intake_in_progress',
    'intake_needs_doc_help',
    'intake_info_requested',
    'intake_greeter_info_requested',
    'intake_ready',
    'intake_reviewing',
    'intake_ready_for_call',
  ],
  prep: ['prep_ready_for_prep', 'prep_preparing', 'prep_info_requested'],
  review: [
    'review_ready_for_qr',
    'review_reviewing',
    'review_ready_for_call',
    'review_signature_requested',
    'review_info_requested',
  ],
  file: [
    'file_ready_to_file',
    'file_efiled',
    'file_mailed',
    'file_rejected',
    'file_accepted',
    'file_not_filing',
  ],
};

export const STAGES = ['intake', 'prep', 'review', 'file'] as const;
export type VitaStage = (typeof STAGES)[number];

// Get stage from state
export function getStageFromState(state: VitaWorkflowState): VitaStage {
  const prefix = state.split('_')[0];
  if (STAGES.includes(prefix as VitaStage)) {
    return prefix as VitaStage;
  }
  return 'intake';
}

// States excluded from SLA tracking (terminal states + pre-consent)
export const EXCLUDED_FROM_SLA: VitaWorkflowState[] = [
  'intake_before_consent',
  'file_accepted',
  'file_rejected',
  'file_not_filing',
  'file_mailed',
];

// States excluded from capacity calculations (terminal or pre-intake states)
export const EXCLUDED_FROM_CAPACITY: VitaWorkflowState[] = [
  'intake_before_consent',
  'intake_in_progress',
  'intake_greeter_info_requested',
  'intake_needs_doc_help',
  'file_mailed',
  'file_accepted',
  'file_not_filing',
];

// States included in capacity (active work)
export const INCLUDED_IN_CAPACITY = VITA_WORKFLOW_STATES.filter(
  (s) => !EXCLUDED_FROM_CAPACITY.includes(s),
);

// States considered "completed" for prior year tracking
export const COMPLETED_STATES: VitaWorkflowState[] = [
  'prep_ready_for_prep',
  'prep_preparing',
  'review_ready_for_qr',
  'review_reviewing',
  'intake_ready_for_call',
  'review_signature_requested',
  'file_ready_to_file',
  'file_efiled',
  'file_accepted',
  'file_rejected',
];

// Role-based state access (matching GetYourRefund's ALLOWABLE_STATES_BY_ROLE)
export const ALLOWABLE_STATES_BY_ROLE: Record<
  string,
  Record<string, VitaWorkflowState[]>
> = {
  // Taxpayers can only work on their own intake before staff assignment.
  taxpayer: {
    intake: [
      'intake_before_consent',
      'intake_in_progress',
      'intake_info_requested',
      'intake_needs_doc_help',
    ],
  },
  // Volunteer preparers can access preparation and the hand-off into review.
  vita_preparer: {
    intake: [
      'intake_ready',
      'intake_greeter_info_requested',
      'intake_needs_doc_help',
      'intake_ready_for_call',
    ],
    prep: ['prep_ready_for_prep', 'prep_preparing', 'prep_info_requested'],
    review: ['review_ready_for_qr'],
    file: ['file_not_filing'],
  },
  // Quality reviewers can access review and filing states.
  vita_quality_reviewer: {
    review: [
      'review_ready_for_qr',
      'review_reviewing',
      'review_ready_for_call',
      'review_signature_requested',
      'review_info_requested',
    ],
    file: [
      'file_ready_to_file',
      'file_efiled',
      'file_mailed',
      'file_rejected',
      'file_accepted',
      'file_not_filing',
    ],
  },
  // Site coordinators and admins can access all states
  vita_site_coordinator: STATES_BY_STAGE,
  admin: STATES_BY_STAGE,
};

// Terminal states that represent completed/closed returns
export const TERMINAL_STATES: VitaWorkflowState[] = [
  'file_accepted',
  'file_mailed',
  'file_rejected',
  'file_not_filing',
];

/**
 * VITA Workflow State Machine Service
 *
 * Manages state transitions for tax returns within JAWN's multi-benefit architecture.
 */
export class VitaWorkflowStateMachine {
  private currentState: VitaWorkflowState;
  private stateHistory: Array<{
    fromState: VitaWorkflowState;
    toState: VitaWorkflowState;
    timestamp: Date;
    initiatedBy?: string;
    reason?: string;
  }> = [];

  constructor(initialState: VitaWorkflowState = 'intake_before_consent') {
    this.currentState = initialState;
  }

  /**
   * Get the current workflow state
   */
  getCurrentState(): VitaWorkflowState {
    return this.currentState;
  }

  /**
   * Get the current stage
   */
  getCurrentStage(): VitaStage {
    return getStageFromState(this.currentState);
  }

  /**
   * Check if a transition is allowed
   * In GetYourRefund, they allow free transitions - we do the same but can add guards
   */
  canTransitionTo(newState: VitaWorkflowState, userRole?: string): boolean {
    // Validate new state exists
    if (!VITA_WORKFLOW_STATES.includes(newState)) {
      return false;
    }

    // A supplied role must be a current VITA role. Unknown or retired role
    // labels must not fall through to unrestricted access.
    if (userRole !== undefined) {
      const allowedStages = ALLOWABLE_STATES_BY_ROLE[userRole];
      if (!allowedStages) return false;
      const targetStage = getStageFromState(newState);
      const allowedStates = allowedStages[targetStage] || [];
      return allowedStates.includes(newState);
    }

    return true;
  }

  /**
   * Transition to a new state
   */
  transitionTo(
    newState: VitaWorkflowState,
    options?: {
      initiatedBy?: string;
      reason?: string;
      userRole?: string;
    },
  ): { success: boolean; error?: string } {
    if (!this.canTransitionTo(newState, options?.userRole)) {
      return {
        success: false,
        error: `Transition from ${this.currentState} to ${newState} is not allowed`,
      };
    }

    const previousState = this.currentState;
    this.currentState = newState;

    // Record in history
    this.stateHistory.push({
      fromState: previousState,
      toState: newState,
      timestamp: new Date(),
      initiatedBy: options?.initiatedBy,
      reason: options?.reason,
    });

    return { success: true };
  }

  /**
   * Advance to the next logical state in the workflow
   * Only advances if the new state is "forward" in the workflow
   */
  advanceTo(newState: VitaWorkflowState): boolean {
    const currentIndex = VITA_WORKFLOW_STATES.indexOf(this.currentState);
    const newIndex = VITA_WORKFLOW_STATES.indexOf(newState);

    if (newIndex > currentIndex) {
      this.transitionTo(newState);
      return true;
    }

    return false;
  }

  /**
   * Get the previous state from history
   */
  getPreviousState(): VitaWorkflowState | null {
    if (this.stateHistory.length > 0) {
      return this.stateHistory[this.stateHistory.length - 1].fromState;
    }
    return null;
  }

  /**
   * Get full state history
   */
  getHistory() {
    return [...this.stateHistory];
  }

  /**
   * Check if this return is included in SLA tracking
   */
  isIncludedInSLA(): boolean {
    return !EXCLUDED_FROM_SLA.includes(this.currentState);
  }

  /**
   * Check if this return counts toward capacity
   */
  isIncludedInCapacity(): boolean {
    return !EXCLUDED_FROM_CAPACITY.includes(this.currentState);
  }

  /**
   * Check if the return is in a "completed" state
   */
  isCompleted(): boolean {
    return COMPLETED_STATES.includes(this.currentState);
  }

  /**
   * Check if the return is in a terminal state
   */
  isTerminal(): boolean {
    return TERMINAL_STATES.includes(this.currentState);
  }

  /**
   * Get available states for a given role
   */
  static getAvailableStatesForRole(
    roleType: string,
  ): Record<string, VitaWorkflowState[]> {
    return ALLOWABLE_STATES_BY_ROLE[roleType] || STATES_BY_STAGE;
  }

  /**
   * Get states to show in client filter
   * All 22 states are visible - no hidden states in the current workflow
   */
  static getStatesForClientFilter(
    roleType: string,
  ): Record<string, VitaWorkflowState[]> {
    return this.getAvailableStatesForRole(roleType);
  }

  /**
   * Calculate completion percentage for progress display
   */
  getCompletionPercentage(): number {
    const currentIndex = VITA_WORKFLOW_STATES.indexOf(this.currentState);
    const totalStates = VITA_WORKFLOW_STATES.length;
    return Math.round((currentIndex / totalStates) * 100);
  }

  /**
   * Get human-readable status label
   */
  getStatusLabel(): string {
    const labels: Record<VitaWorkflowState, string> = {
      intake_before_consent: 'Awaiting Consent',
      intake_in_progress: 'Intake In Progress',
      intake_needs_doc_help: 'Needs Document Help',
      intake_info_requested: 'Info Requested',
      intake_greeter_info_requested: 'Greeter Follow-up',
      intake_ready: 'Ready for Review',
      intake_reviewing: 'Intake Under Review',
      intake_ready_for_call: 'Ready for Call',
      prep_ready_for_prep: 'Ready for Preparation',
      prep_preparing: 'In Preparation',
      prep_info_requested: 'Preparer Needs Info',
      review_ready_for_qr: 'Ready for Quality Review',
      review_reviewing: 'Under Quality Review',
      review_ready_for_call: 'Review Call Needed',
      review_signature_requested: 'Awaiting Signature',
      review_info_requested: 'Reviewer Needs Info',
      file_ready_to_file: 'Ready to File',
      file_efiled: 'E-Filed',
      file_mailed: 'Mailed',
      file_rejected: 'Rejected by IRS',
      file_accepted: 'Accepted by IRS',
      file_not_filing: 'Not Filing',
    };
    return labels[this.currentState] || this.currentState;
  }

  /**
   * Get stage label
   */
  getStageLabel(): string {
    const stage = this.getCurrentStage();
    const labels: Record<VitaStage, string> = {
      intake: 'Intake',
      prep: 'Preparation',
      review: 'Review',
      file: 'Filing',
    };
    return labels[stage];
  }
}

/**
 * State transition event types for integration with JAWN's event system
 */
export interface VitaStateTransitionEvent {
  sessionId: string;
  fromState: VitaWorkflowState;
  toState: VitaWorkflowState;
  stage: VitaStage;
  timestamp: Date;
  initiatedBy: string;
  reason?: string;
  // JAWN-specific: cross-enrollment context
  clientCaseId?: string;
  householdProfileId?: string;
}

/**
 * Actions to trigger on state transitions
 * Matches GetYourRefund's after_transition hooks
 */
export const STATE_TRANSITION_ACTIONS: Partial<
  Record<VitaWorkflowState, string[]>
> = {
  file_accepted: [
    'send_acceptance_notification',
    'trigger_cross_enrollment_check',
    'update_metrics',
  ],
  file_rejected: [
    'send_rejection_notification',
    'flag_for_review',
    'update_metrics',
  ],
  file_not_filing: ['send_not_filing_notification', 'update_metrics'],
  file_mailed: ['send_mailed_notification', 'update_metrics'],
  prep_ready_for_prep: ['send_ready_for_prep_notification', 'update_metrics'],
  file_efiled: ['send_efiled_notification', 'update_metrics'],
  review_signature_requested: ['send_signature_request', 'update_metrics'],
};

export default VitaWorkflowStateMachine;
