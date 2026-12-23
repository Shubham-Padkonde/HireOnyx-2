// Strict worker preload. Refuse runtimes that cannot revoke bootstrap access.
// No API imports, database handles or document bytes are available here.
const permission = process.permission;
if (!permission?.drop || permission.has('child') || permission.has('worker') ||
    permission.has('fs.write') || permission.has('inspector')) process.exit(78);
permission.drop('fs.read', __filename);
if (permission.has('fs.read', __filename)) process.exit(78);
// Only forked document workers have IPC. The parent withholds the PDF until
// the launcher and this Node preload have both succeeded.
if (process.send) process.send('pdf-isolated-v1');
