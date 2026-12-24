/** The browser's own English words for a request whose reply never came. */
export const noReply = (message: string) => /Failed to fetch|NetworkError when attempting|Load failed$/.test(message);
