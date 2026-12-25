// Steps for a daily reminder. The iPhone does the reminding, so it works with
// the app closed and needs no notification permission here.
export default function EveningReminder() {
  return (
    <div className="space-y-2 border-t border-gray-200 pt-4 text-sm text-gray-700 dark:border-white/10 dark:text-gray-300">
      <h3 className="font-semibold text-gray-900 dark:text-gray-100">Evening reminder</h3>
      <ol className="list-decimal space-y-1.5 pl-5">
        <li>Open the Shortcuts app, tap <b>Automation</b>, then <b>+</b>.</li>
        <li>Choose <b>Time of Day</b>. Set 9:00 PM, <b>Daily</b> and <b>Run Immediately</b>, then <b>Next</b>.</li>
        <li>Choose <b>New Blank Automation</b> and add <b>Show Notification</b>.</li>
        <li>Type “Did you add today’s expenses?” and tap <b>Done</b>.</li>
      </ol>
    </div>
  )
}
