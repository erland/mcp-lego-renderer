// Administrative policy; never supplied by an MCP request.
export const DEFAULT_DAILY_JOBS=10;
export function isDailyJobLimit(value:unknown):value is number{
  return typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=1000;
}
export function dailyJobLimit(raw:string|undefined):number{
  if(raw===undefined||raw==='')return DEFAULT_DAILY_JOBS;
  const value=Number(raw);
  // Only canonical decimal integers; reject whitespace, signs, exponent,
  // fractions, leading zeroes and overflow. Never echo the configured value.
  if(!isDailyJobLimit(value)||String(value)!==raw)throw Error('Invalid LEGO_MAX_DAILY_JOBS');
  return value;
}
