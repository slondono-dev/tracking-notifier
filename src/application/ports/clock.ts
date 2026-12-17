// The application asks for the time through this port so tests can control it
export interface Clock {
  now(): Date;
}