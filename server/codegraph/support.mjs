export class HttpError extends Error{constructor(message,status=400){super(message);this.status=status}}
export const localMinute=value=>new Date(value).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'});
