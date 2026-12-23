export const SUMMARY_MAX_LIMIT = 50;
export const SUMMARY_DEFAULT_LIMIT = 20;

export const SUMMARY_MAX_DAYS = 365;

export const DOCUMENT_CODE_MAX_LENGTH = 40;
export const DOCUMENT_CODE_PATTERN = new RegExp(
  `^[A-Za-z0-9._/-]{1,${DOCUMENT_CODE_MAX_LENGTH}}$`,
);

export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
