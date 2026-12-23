export enum JobOperationProgress {
  NOT_STARTED = 'NOT_STARTED',
  NOT_DONE = 'NOT_DONE',
  DONE = 'DONE',
  OVERDUE = 'OVERDUE',
}

export enum JobOperationEvaluation {
  ON_TIME = 'ON_TIME',
  LATE = 'LATE',
}

export enum ProductionExecutionOperationSort {
  DEFAULT = 'default',
  NAME = 'name',
  REMAINING_JOB_COUNT = 'remainingJobCount',
}
