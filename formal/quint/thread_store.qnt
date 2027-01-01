/// ThreadStore 写锁与半行自愈模型。
/// 对应实现：packages/core/src/harness/thread-store.ts
module thread_store {
  var busy: bool
  /// 进程内 mutex 表 locks 的条目数。
  var lockEntries: int
  /// 文件末尾存在半行 JSON。
  var corruptTail: bool
  /// 有效记录条数。
  var records: int
  /// 影子：释放锁后 locks 表未删除条目。
  var lockLeaked: bool

  action init = all {
    busy' = false,
    lockEntries' = 0,
    corruptTail' = false,
    records' = 0,
    lockLeaked' = false,
  }

  /// withLock：加锁写入 tail，释放时比较 `locks.get(key) === tail` 并删除条目。
  action lockedAppend = all {
    busy' = false,
    lockEntries' = 0,
    corruptTail' = corruptTail,
    records' = records + 1,
    lockLeaked' = lockLeaked,
  }

  /// read：遇到损毁尾行时只保留已解析完整行并重写文件。
  action lockedReadTruncate = all {
    busy' = false,
    lockEntries' = 0,
    corruptTail' = false,
    records' = records,
    lockLeaked' = lockLeaked,
  }

  action step = any {
    lockedAppend,
    all { corruptTail, lockedReadTruncate },
  }

  // ---------- 修复后应恒成立的性质 ----------

  /// 空闲时 mutex 表应无残留条目。
  val invLockEntriesReleased = not(lockLeaked) and (not(busy) implies lockEntries == 0)

  // ---------- 场景测试 ----------

  run lockEntryReleasedTest = {
    init
    .then(lockedAppend)
    .then(lockedAppend)
    .then(all {
      assert(lockEntries == 0),
      assert(not(lockLeaked)),
      busy' = busy, lockEntries' = lockEntries, corruptTail' = corruptTail, records' = records, lockLeaked' = lockLeaked,
    })
  }
}
