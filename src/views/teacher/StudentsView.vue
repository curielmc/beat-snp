<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between">
      <div>
        <h1 class="text-xl font-bold flex items-center gap-2">
          <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
          Students &amp; Groups
        </h1>
        <p class="text-base-content/70">Set up groups, place students, and track each group's performance</p>
      </div>
      <div class="flex gap-2">
        <button class="btn btn-outline btn-sm gap-2" @click="openCreateGroupModal">
          <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6" /></svg>
          Create Group
        </button>
        <button class="btn btn-primary btn-sm gap-2" @click="showOpenFundModal = true">
          <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v3m0 0v3m0-3h3m-3 0H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          Open New Fund for Class
        </button>
      </div>
    </div>

    <!-- Group Setup -->
    <div v-if="!loading && currentClass" class="card bg-base-100 shadow-sm border border-base-300">
      <div class="card-body p-4 gap-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 class="font-bold">Group setup</h2>
            <p class="text-sm text-base-content/60">
              {{ classGroups.length }} group{{ classGroups.length === 1 ? '' : 's' }}
              · {{ classStudentCount }} student{{ classStudentCount === 1 ? '' : 's' }}
              <template v-if="classUnassigned.length"> · <span class="text-warning font-medium">{{ classUnassigned.length }} waiting for a group</span></template>
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select v-if="teacher.classes.length > 1" class="select select-bordered select-sm" :value="currentClass.id" @change="switchClass($event.target.value)" aria-label="Class">
              <option v-for="c in teacher.classes" :key="c.id" :value="c.id">{{ c.class_name }}</option>
            </select>
            <span v-else class="font-medium text-sm">{{ currentClass.class_name }}</span>
            <span class="badge badge-outline font-mono" title="Class code">{{ currentClass.code }}</span>
          </div>
        </div>

        <ClassInviteLink :code="currentClass.code" :class-name="currentClass.class_name" />

        <div>
          <p class="text-sm font-medium mb-2">How do students get into a group?</p>
          <div class="grid gap-2 sm:grid-cols-2">
            <label
              v-for="opt in groupModeOptions" :key="opt.value"
              class="flex gap-3 items-start rounded-lg border p-3 cursor-pointer transition-colors"
              :class="groupMode === opt.value ? 'border-primary bg-primary/5' : 'border-base-300 hover:bg-base-200'"
            >
              <input type="radio" class="radio radio-primary radio-sm mt-0.5" name="group-mode" :value="opt.value" :checked="groupMode === opt.value" @change="saveGroupMode(opt.value)" />
              <span>
                <span class="font-medium text-sm block">{{ opt.label }}</span>
                <span class="text-xs text-base-content/60">{{ opt.help }}</span>
              </span>
            </label>
          </div>
          <p v-if="groupModeSaved" class="text-xs text-success mt-1">{{ groupModeSaved }}</p>
        </div>

        <!-- First-time guide -->
        <ol v-if="!classGroups.length" class="steps steps-vertical sm:steps-horizontal text-sm">
          <li class="step step-primary">Create groups<span class="text-xs text-base-content/60 block">Use "Create groups" — you can make several at once</span></li>
          <li class="step">Send the invite link<span class="text-xs text-base-content/60 block">Copy it above and email it to your students</span></li>
          <li class="step">{{ groupMode === 'teacher_assign' ? 'Assign students' : 'Students pick a group' }}<span class="text-xs text-base-content/60 block">{{ groupMode === 'teacher_assign' ? 'New sign-ups appear below, ready to place' : 'Anyone left over appears below for you to place' }}</span></li>
        </ol>
        <div v-if="!classGroups.length">
          <button class="btn btn-primary btn-sm" @click="openCreateGroupModal">Create groups</button>
        </div>
      </div>
    </div>

    <!-- Fund Visibility Controls -->
    <div v-if="classFunds.length > 1" class="card bg-base-100 shadow-sm border border-base-300">
      <div class="card-body p-4">
        <h3 class="font-semibold text-sm mb-2">Fund Visibility on Leaderboard</h3>
        <p class="text-xs text-base-content/50 mb-3">Toggle which funds students can see on the leaderboard.</p>
        <div class="flex flex-wrap gap-3">
          <label v-for="fund in classFunds" :key="fund.fund_number" class="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              class="toggle toggle-sm toggle-primary"
              :checked="!fund.hidden"
              @change="toggleFundVisibility(fund)"
            />
            <span class="text-sm">{{ fund.fund_name || 'Fund ' + fund.fund_number }}</span>
            <span v-if="fund.hidden" class="badge badge-ghost badge-xs">Hidden</span>
          </label>
        </div>
      </div>
    </div>

    <div v-if="loading" class="flex justify-center py-12">
      <span class="loading loading-spinner loading-lg"></span>
    </div>

    <template v-else>
      <!-- Unassigned Students -->
      <div v-if="classUnassigned.length > 0" class="card bg-warning/10 shadow border border-warning/30">
        <div class="card-body">
          <h2 class="card-title text-lg flex items-center gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 text-warning" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
            Students waiting for a group ({{ classUnassigned.length }})
          </h2>
          <p class="text-sm text-base-content/60 mb-3">These students joined the class but aren't in a group yet. Pick a group for each one, or create a new group for them.</p>
          <div v-if="assignError" class="alert alert-error text-sm mb-3">⚠️ {{ assignError }}</div>

          <div class="space-y-2">
            <div v-for="student in classUnassigned" :key="student.id" class="flex items-center gap-3 bg-base-100 rounded-lg p-3">
              <span class="font-medium flex-1">{{ student.name }}</span>
              <button class="btn btn-ghost btn-sm text-primary" @click="viewAsStudent({ id: student.userId || student.id, name: student.name, email: student.email })">View as Student</button>
              <select v-model="assignTargets[student.id]" class="select select-bordered select-sm w-48">
                <option value="">Select group...</option>
                <option v-for="group in classGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
                <option value="__new__">+ Create new group</option>
              </select>
              <input
                v-if="assignTargets[student.id] === '__new__'"
                v-model="newGroupNames[student.id]"
                type="text"
                class="input input-bordered input-sm w-40"
                placeholder="Group name"
              />
              <button
                class="btn btn-primary btn-sm"
                :disabled="!assignTargets[student.id] || (assignTargets[student.id] === '__new__' && !newGroupNames[student.id]?.trim())"
                @click="handleAssign(student)"
              >Assign</button>
              <button class="btn btn-ghost btn-sm text-error" @click="openKickModal(student)" title="Remove student">X</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Kick Confirm Modal -->
      <dialog class="modal" :class="{ 'modal-open': showKickModal }">
        <div class="modal-box">
          <h3 class="font-bold text-lg mb-2">Remove Student</h3>
          <p class="text-base-content/60 mb-4">What would you like to do with <strong>{{ kickStudentName }}</strong>?</p>
          <div class="flex flex-col gap-2">
            <button class="btn btn-warning" @click="confirmKickFromGroup">Kick from Group</button>
            <p class="text-xs text-base-content/50 text-center">Removes from their group but they can be reassigned or rejoin</p>
            <div class="divider my-0"></div>
            <button class="btn btn-error" @click="confirmKick">Remove Permanently</button>
            <p class="text-xs text-base-content/50 text-center">Removes from the class entirely and blocks their email from rejoining</p>
          </div>
          <div class="modal-action">
            <button class="btn btn-ghost" @click="showKickModal = false">Cancel</button>
          </div>
        </div>
        <form method="dialog" class="modal-backdrop" @click="showKickModal = false"><button>close</button></form>
      </dialog>

      <!-- Award Cash Modal -->
      <dialog class="modal" :class="{ 'modal-open': showAwardModal }">
        <div class="modal-box">
          <h3 class="font-bold text-lg mb-4">Adjust Cash — {{ awardGroupName }}</h3>
          <!-- Target selector: group portfolio or a student's fund -->
          <div v-if="awardFundOptions.length > 0" class="form-control mb-4">
            <label class="label"><span class="label-text">Target</span></label>
            <select v-model="awardTargetId" class="select select-bordered w-full">
              <option :value="null">Group Portfolio</option>
              <option v-for="f in awardFundOptions" :key="f.id" :value="f.id">
                {{ f.studentName }} — {{ f.fund_name || 'Fund ' + (f.fund_number || 1) }}
              </option>
            </select>
          </div>
          <div class="flex gap-2 mb-4">
            <button class="btn flex-1" :class="awardType === 'add' ? 'btn-success' : 'btn-ghost'" @click="awardType = 'add'">+ Add Cash</button>
            <button class="btn flex-1" :class="awardType === 'subtract' ? 'btn-error' : 'btn-ghost'" @click="awardType = 'subtract'">− Subtract Cash</button>
          </div>
          <div class="form-control mb-4">
            <label class="label"><span class="label-text">Amount ($)</span></label>
            <input v-model.number="awardAmount" type="number" min="1" step="100" class="input input-bordered w-full" placeholder="e.g. 5000" />
          </div>
          <div class="modal-action">
            <button class="btn btn-ghost" @click="showAwardModal = false">Cancel</button>
            <button class="btn" :class="awardType === 'add' ? 'btn-success' : 'btn-error'" :disabled="!awardAmount || awardAmount <= 0" @click="confirmAward">
              {{ awardType === 'add' ? 'Add Cash' : 'Subtract Cash' }}
            </button>
          </div>
        </div>
        <form method="dialog" class="modal-backdrop" @click="showAwardModal = false"><button>close</button></form>
      </dialog>

      <!-- Open New Fund for Class Modal -->
      <dialog class="modal" :class="{ 'modal-open': showOpenFundModal }">
        <div class="modal-box">
          <h3 class="font-bold text-lg mb-4">Open New Fund for Entire Class</h3>
          <p class="text-sm text-base-content/60 mb-4">This creates a new fund for every group in the class simultaneously.</p>
          <div class="form-control mb-3">
            <label class="label"><span class="label-text">Fund Name</span></label>
            <input v-model="openFundForm.name" type="text" placeholder="e.g. Sector Rotation Fund" class="input input-bordered" maxlength="50" />
          </div>
          <div class="form-control mb-3">
            <label class="label"><span class="label-text">Investment Thesis (optional)</span></label>
            <textarea v-model="openFundForm.thesis" placeholder="Describe the fund's strategy..." class="textarea textarea-bordered" rows="2" maxlength="280"></textarea>
          </div>
          <div class="form-control mb-3">
            <label class="label"><span class="label-text">Starting Cash ($)</span></label>
            <input v-model.number="openFundForm.cash" type="number" min="1000" step="1000" class="input input-bordered" />
          </div>
          <div class="modal-action">
            <button class="btn btn-ghost" @click="showOpenFundModal = false">Cancel</button>
            <button class="btn btn-primary" @click="handleOpenClassFund" :disabled="!openFundForm.name.trim() || openingFund">
              <span v-if="openingFund" class="loading loading-spinner loading-sm"></span>
              Open Fund
            </button>
          </div>
        </div>
        <form method="dialog" class="modal-backdrop" @click="showOpenFundModal = false"><button>close</button></form>
      </dialog>

      <!-- Create Group Modal -->
      <dialog class="modal" :class="{ 'modal-open': showCreateGroupModal }">
        <div class="modal-box">
          <h3 class="font-bold text-lg mb-1">Create groups</h3>
          <p class="text-sm text-base-content/60 mb-4">For {{ currentClass?.class_name }}. Each group gets its own portfolio with the class starting cash.</p>
          <div role="tablist" class="tabs tabs-boxed mb-4">
            <button role="tab" class="tab" :class="{ 'tab-active': createMode === 'several' }" @click="createMode = 'several'">Several at once</button>
            <button role="tab" class="tab" :class="{ 'tab-active': createMode === 'one' }" @click="createMode = 'one'">One named group</button>
          </div>
          <div v-if="createMode === 'several'" class="flex gap-3 mb-4">
            <div class="form-control w-28">
              <label class="label"><span class="label-text">How many</span></label>
              <input v-model.number="createGroupCount" type="number" min="1" max="30" class="input input-bordered w-full" />
            </div>
            <div class="form-control flex-1">
              <label class="label"><span class="label-text">Name prefix</span></label>
              <input v-model="createGroupPrefix" type="text" placeholder="Group" class="input input-bordered w-full" />
            </div>
          </div>
          <p v-if="createMode === 'several'" class="text-xs text-base-content/60 -mt-2 mb-4">Creates {{ plannedGroupNames.join(', ') || '—' }}. You can rename any group later.</p>
          <div v-else class="form-control mb-4">
            <label class="label"><span class="label-text">Group Name</span></label>
            <input v-model="createGroupName" type="text" placeholder="e.g. Team Alpha" class="input input-bordered w-full" @keydown.enter="handleCreateGroup" />
          </div>
          <p v-if="createGroupError" class="text-error text-sm mb-2">{{ createGroupError }}</p>
          <div class="modal-action">
            <button class="btn btn-ghost" @click="showCreateGroupModal = false">Cancel</button>
            <button class="btn btn-primary" :disabled="creatingGroups || (createMode === 'one' ? !createGroupName.trim() : !plannedGroupNames.length)" @click="handleCreateGroup">
              <span v-if="creatingGroups" class="loading loading-spinner loading-sm"></span>
              {{ createMode === 'one' ? 'Create' : `Create ${plannedGroupNames.length} group${plannedGroupNames.length === 1 ? '' : 's'}` }}
            </button>
          </div>
        </div>
        <form method="dialog" class="modal-backdrop" @click="showCreateGroupModal = false"><button>close</button></form>
      </dialog>

      <!-- Delete Group Modal -->
      <dialog class="modal" :class="{ 'modal-open': showDeleteGroupModal }">
        <div class="modal-box">
          <h3 class="font-bold text-lg text-error mb-2">Delete Group</h3>
          <p class="mb-2">This will permanently delete <strong>{{ deleteGroupTarget?.name }}</strong> and its portfolio/holdings.</p>
          <p v-if="deleteGroupTarget?.members?.length" class="text-sm text-base-content/60 mb-4">{{ deleteGroupTarget.members.length }} member(s) will become unassigned.</p>
          <div class="modal-action">
            <button class="btn btn-ghost" @click="showDeleteGroupModal = false">Cancel</button>
            <button class="btn btn-error" :disabled="deletingGroup" @click="handleDeleteGroup">
              <span v-if="deletingGroup" class="loading loading-spinner loading-sm"></span>
              Delete Group
            </button>
          </div>
        </div>
        <form method="dialog" class="modal-backdrop" @click="showDeleteGroupModal = false"><button>close</button></form>
      </dialog>

      <!-- Send Lesson Modal -->
      <dialog class="modal" :class="{ 'modal-open': showLessonModal }">
        <div class="modal-box max-w-2xl">
          <h3 class="font-bold text-lg mb-1">Send Investment Lesson</h3>
          <p class="text-sm text-base-content/60 mb-4">
            Sending to: <strong>{{ lessonTargetName }}</strong>
            <span class="badge badge-sm ml-1">{{ lessonTargetType }}</span>
          </p>

          <!-- Search & Filter -->
          <div class="flex gap-2 mb-3">
            <input
              v-model="lessonSearch"
              type="text"
              placeholder="Search lessons..."
              class="input input-bordered input-sm flex-1"
            />
            <select v-model="lessonTypeFilter" class="select select-bordered select-sm">
              <option value="">All Categories</option>
              <option v-for="t in lessonTypes" :key="t" :value="t">{{ formatLessonType(t) }}</option>
            </select>
            <select v-model="lessonDifficultyFilter" class="select select-bordered select-sm">
              <option value="">All Levels</option>
              <option value="basic">Basic</option>
              <option value="advanced">Advanced</option>
            </select>
          </div>

          <!-- Lesson List -->
          <div class="max-h-72 overflow-y-auto border border-base-300 rounded-lg mb-4">
            <div
              v-for="lesson in filteredLessons"
              :key="lesson.id"
              class="px-3 py-2 border-b border-base-200 cursor-pointer hover:bg-base-200 transition-colors"
              :class="{ 'bg-info/10 border-info/30': selectedLessonId === lesson.id }"
              @click="selectedLessonId = selectedLessonId === lesson.id ? null : lesson.id"
            >
              <div class="flex items-center gap-2">
                <span class="font-medium text-sm flex-1">{{ lesson.title }}</span>
                <span class="badge badge-xs" :class="lesson.difficulty === 'advanced' ? 'badge-warning' : 'badge-success'">{{ lesson.difficulty }}</span>
                <span class="badge badge-xs badge-ghost">{{ formatLessonType(lesson.lesson_type) }}</span>
              </div>
              <p class="text-xs text-base-content/50 mt-1 line-clamp-2">{{ lesson.content }}</p>
            </div>
            <div v-if="filteredLessons.length === 0" class="p-4 text-center text-base-content/50 text-sm">
              No lessons match your search.
            </div>
          </div>

          <div class="modal-action">
            <button class="btn btn-ghost" @click="showLessonModal = false">Cancel</button>
            <button
              class="btn btn-outline btn-info"
              :disabled="sendingLessonId"
              @click="confirmSendLesson(null)"
            >
              <span v-if="sendingLessonId && !selectedLessonId" class="loading loading-spinner loading-xs"></span>
              Send Random Lesson
            </button>
            <button
              class="btn btn-info"
              :disabled="!selectedLessonId || sendingLessonId"
              @click="confirmSendLesson(selectedLessonId)"
            >
              <span v-if="sendingLessonId && selectedLessonId" class="loading loading-spinner loading-xs"></span>
              Send Selected Lesson
            </button>
          </div>
        </div>
        <form method="dialog" class="modal-backdrop" @click="showLessonModal = false"><button>close</button></form>
      </dialog>

      <div v-if="awardSuccess" class="alert alert-success">
        <span>{{ awardSuccess }}</span>
      </div>
      <div v-if="lessonSuccess" class="alert alert-info">
        <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
        <span>{{ lessonSuccess }}</span>
      </div>

      <!-- Per-group sections -->
      <div v-for="group in rankedGroups" :key="group.id" class="bg-base-100 shadow rounded-xl overflow-hidden">
        <div class="p-4 cursor-pointer select-none flex items-center justify-between" @click="toggleGroupExpand(group.id)">
          <div class="flex items-center justify-between pr-4">
            <div class="flex items-center gap-2">
              <!-- Inline rename -->
              <span v-if="editingGroupId === group.id" class="flex items-center gap-1" @click.stop>
                <input
                  v-model="editingGroupName"
                  type="text"
                  class="input input-bordered input-sm w-36 font-bold"
                  @keydown.enter.stop.prevent="saveGroupName(group)"
                  @click.stop
                  ref="groupNameInput"
                  autofocus
                />
                <button class="btn btn-primary btn-sm" @click.stop.prevent="saveGroupName(group)">Save</button>
                <button class="btn btn-ghost btn-sm" @click.stop.prevent="editingGroupId = null">✕</button>
              </span>
              <span v-else class="flex items-center gap-1">
                <span class="font-bold">{{ group.name }}</span>
                <button class="btn btn-ghost btn-xs px-1" @click.stop.prevent="startEditingName(group)" title="Rename group">✏️</button>
              </span>
              <span class="badge badge-sm" :class="group.returnPct >= 0 ? 'badge-success' : 'badge-error'">
                {{ group.returnPct >= 0 ? '+' : '' }}{{ group.returnPct.toFixed(1) }}%
              </span>
              <!-- Student configure toggle -->
              <label class="flex items-center gap-1 ml-2" @click.stop>
                <span class="text-xs text-base-content/60">Student edit</span>
                <input
                  type="checkbox"
                  class="toggle toggle-xs toggle-primary"
                  :checked="group.allow_student_configure"
                  @click.stop
                  @change="toggleStudentConfigure(group, $event.target.checked)"
                />
              </label>
            </div>
            <span class="text-sm text-base-content/60">{{ group.memberNames?.join(', ') }}</span>
          </div>
          <span class="text-base-content/40 text-lg">{{ expandedGroups.has(group.id) ? '▲' : '▼' }}</span>
        </div>
        <div v-show="expandedGroups.has(group.id)" class="px-4 pb-4">
          <!-- Members -->
          <div class="mb-3">
            <span class="text-sm text-base-content/60">Members:</span>
            <div class="space-y-1 mt-1">
              <div v-for="s in group.members" :key="s.id" class="flex items-center gap-2 bg-base-200 rounded-lg px-3 py-2">
                <span class="text-sm font-medium flex-1">{{ s.name }}</span>
                <button
                  class="btn btn-ghost btn-xs text-primary"
                  @click="viewAsStudent({ id: s.user_id || s.id, name: s.name, email: s.email })"
                  title="View as this student"
                >
                  View as Student
                </button>
                <button
                  class="btn btn-ghost btn-xs text-info gap-1"
                  :disabled="sendingLessonId === (s.user_id || s.id)"
                  @click="openLessonModal(s.user_id || s.id, 'user', s.name)"
                  title="Send lesson to this student"
                >
                  <span v-if="sendingLessonId === (s.user_id || s.id)" class="loading loading-spinner loading-xs"></span>
                  <svg v-else xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
                  Send Lesson
                </button>
                <select
                  class="select select-ghost select-xs w-auto min-w-0"
                  @change="handleTransfer(s, group.id, $event.target.value); $event.target.value = ''"
                >
                  <option value="" selected>Move...</option>
                  <option v-for="g in otherGroups(group.id)" :key="g.id" :value="g.id">{{ g.name }}</option>
                </select>
                <button class="btn btn-ghost btn-xs text-error px-1" @click="openKickModal(s)" title="Remove student">X</button>
              </div>
            </div>
          </div>

          <!-- Stats -->
          <div class="stats stats-vertical sm:stats-horizontal bg-base-200 rounded-lg w-full mb-4">
            <div class="stat py-2">
              <div class="stat-title text-xs">Portfolio Value</div>
              <div class="stat-value text-lg">${{ group.totalValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}</div>
            </div>
            <div class="stat py-2">
              <div class="stat-title text-xs">Cash</div>
              <div class="stat-value text-lg">${{ (group.cash || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}</div>
            </div>
            <div class="stat py-2">
              <div class="stat-title text-xs">Return</div>
              <div class="stat-value text-lg" :class="group.returnPct >= 0 ? 'text-success' : 'text-error'">{{ group.returnPct >= 0 ? '+' : '' }}{{ group.returnPct.toFixed(1) }}%</div>
            </div>
          </div>

          <div class="flex gap-2 mb-4">
            <button class="btn btn-sm btn-success btn-outline" @click="openAwardModal(group)">$ Adjust Cash</button>
            <button
              class="btn btn-sm btn-info btn-outline gap-1"
              @click="openLessonModal(group.id, 'group', group.name)"
            >
              <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
              Send Lesson to Group
            </button>
            <button class="btn btn-sm btn-error btn-outline" @click="openDeleteGroupModal(group)">Delete Group</button>
          </div>

          <!-- Holdings Table -->
          <div class="overflow-x-auto">
            <table class="table table-sm table-zebra">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Ticker</th>
                  <th>Shares</th>
                  <th class="text-right">Avg Cost</th>
                  <th class="text-right">Current</th>
                  <th class="text-right">Market Value</th>
                  <th class="text-right">Gain/Loss</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="h in groupHoldings[group.id] || []" :key="h.ticker">
                  <td class="max-w-[150px] truncate font-semibold" :title="h.companyName">{{ h.companyName }}</td>
                  <td class="font-mono font-bold">{{ h.ticker }}</td>
                  <td>{{ Number(h.shares).toFixed(4) }}</td>
                  <td class="text-right font-mono">${{ Number(h.avg_cost).toFixed(2) }}</td>
                  <td class="text-right font-mono">${{ h.currentPrice.toFixed(2) }}</td>
                  <td class="text-right font-mono">${{ h.marketValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}</td>
                  <td class="text-right font-mono" :class="h.gainLoss >= 0 ? 'text-success' : 'text-error'">
                    {{ h.gainLoss >= 0 ? '+' : '' }}${{ h.gainLoss.toFixed(2) }}
                  </td>
                </tr>
                <tr v-if="!groupHoldings[group.id]?.length">
                  <td colspan="7" class="text-center text-base-content/50">No holdings yet</td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Student Personal Funds -->
          <div v-if="studentFunds[group.id]?.length" class="mt-4">
            <h4 class="font-semibold text-sm mb-2">Student Personal Funds</h4>
            <div class="overflow-x-auto">
              <table class="table table-sm table-zebra">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Fund</th>
                    <th>Thesis</th>
                    <th class="text-right">Value</th>
                    <th class="text-right">Return</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="sf in studentFunds[group.id]" :key="sf.id">
                    <td class="text-sm">{{ sf.studentName }}</td>
                    <td class="text-sm font-semibold">{{ sf.fund_name || 'Fund ' + (sf.fund_number || 1) }}</td>
                    <td class="text-xs text-base-content/60 max-w-[200px] truncate">{{ sf.fund_thesis || '-' }}</td>
                    <td class="text-right font-mono">${{ Number(sf.cash_balance || 0).toLocaleString('en-US', { maximumFractionDigits: 0 }) }}</td>
                    <td class="text-right font-mono text-base-content/50">-</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { reactive, ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTeacherStore } from '../../stores/teacher'
import { useAuthStore } from '../../stores/auth'
import { supabase } from '../../lib/supabase'
import ClassInviteLink from '../../components/ClassInviteLink.vue'

const teacher = useTeacherStore()
const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

const loading = ref(true)

// Everything on this page is scoped to one class (?class_id=, else the active class).
const currentClass = computed(() => teacher.resolveClass(route.query.class_id))
const classGroups = computed(() => teacher.groups.filter(g => g.class_id === currentClass.value?.id))
const classUnassigned = computed(() => teacher.unassignedStudents.filter(s => s.class_id === currentClass.value?.id))
const classStudentCount = computed(() => teacher.students.filter(s => s.class_id === currentClass.value?.id).length)

async function refreshGroups() {
  rankedGroups.value = currentClass.value ? await teacher.getRankedGroups(currentClass.value.id) : []
}

function switchClass(classId) {
  auth.setActiveClass(classId)
  router.replace({ query: { ...route.query, class_id: classId } })
}


const groupModeOptions = [
  { value: 'student_choice', label: 'Students choose', help: 'When they sign up with the class code, students join an existing group or start a new one.' },
  { value: 'teacher_assign', label: 'I assign them', help: 'Students sign up without a group and wait here until you place them.' }
]
const groupMode = computed(() => currentClass.value?.group_mode || 'student_choice')
const groupModeSaved = ref('')
async function saveGroupMode(mode) {
  if (!currentClass.value || mode === groupMode.value) return
  const result = await teacher.updateGroupMode(currentClass.value.id, mode)
  groupModeSaved.value = result?.error ? `Couldn't save: ${result.error}` : 'Saved'
  setTimeout(() => { groupModeSaved.value = '' }, 2500)
}
const rankedGroups = ref([])
const groupHoldings = reactive({})
const studentFunds = reactive({})
const assignTargets = reactive({})
const assignError = ref("")
const newGroupNames = reactive({})

// Inline group rename
const editingGroupId = ref(null)
const expandedGroups = ref(new Set())
function toggleGroupExpand(groupId) {
  if (expandedGroups.value.has(groupId)) {
    expandedGroups.value.delete(groupId)
  } else {
    expandedGroups.value.add(groupId)
  }
  expandedGroups.value = new Set(expandedGroups.value) // trigger reactivity
}
const editingGroupName = ref('')

function startEditingName(group) {
  editingGroupId.value = group.id
  editingGroupName.value = group.name
}

async function saveGroupName(group) {
  const newName = editingGroupName.value.trim()
  if (newName && newName !== group.name) {
    await supabase.from('groups').update({ name: newName }).eq('id', group.id)
    await refreshGroups()
  }
  editingGroupId.value = null
}

async function toggleStudentConfigure(group, checked) {
  await supabase.from('groups').update({ allow_student_configure: checked }).eq('id', group.id)
  group.allow_student_configure = checked
}

async function viewAsStudent(student) {
  const result = await auth.startMasquerade(student)
  if (result?.error) {
    alert('Masquerade failed: ' + result.error)
    return
  }
  router.push('/leaderboard')
}

// Kick student
const showKickModal = ref(false)
const kickTarget = ref(null)
const kickStudentName = ref('')

// Award cash
const showAwardModal = ref(false)
const awardGroupId = ref(null)
const awardGroupName = ref('')
const awardType = ref("add")
const awardAmount = ref(null)
const awardSuccess = ref('')
const awardTargetId = ref(null)
const awardFundOptions = ref([])

// Create Group
const showCreateGroupModal = ref(false)
const createGroupName = ref('')
const createGroupError = ref('')
const createMode = ref('several')
const createGroupCount = ref(4)
const createGroupPrefix = ref('Group')
const creatingGroups = ref(false)

// "Group 1".."Group N", skipping names already used in this class.
const plannedGroupNames = computed(() => {
  const count = Math.min(Math.max(Number(createGroupCount.value) || 0, 0), 30)
  const prefix = createGroupPrefix.value.trim() || 'Group'
  const taken = new Set(classGroups.value.map(g => g.name.toLowerCase()))
  const names = []
  for (let i = 1; names.length < count && i < count + 100; i++) {
    const name = `${prefix} ${i}`
    if (!taken.has(name.toLowerCase())) names.push(name)
  }
  return names
})

function openCreateGroupModal() {
  createGroupError.value = ''
  createMode.value = classGroups.value.length ? 'one' : 'several'
  showCreateGroupModal.value = true
}

async function handleCreateGroup() {
  createGroupError.value = ''
  if (!currentClass.value || creatingGroups.value) return
  const names = createMode.value === 'one' ? [createGroupName.value.trim()] : plannedGroupNames.value
  if (!names.length || !names[0]) return
  creatingGroups.value = true
  try {
    for (const name of names) {
      const result = await teacher.createGroup(currentClass.value.id, name)
      if (result.error) {
        createGroupError.value = `Couldn't create "${name}": ${result.error}`
        return
      }
    }
    showCreateGroupModal.value = false
    createGroupName.value = ''
  } finally {
    creatingGroups.value = false
    await refreshGroups()
  }
}

// Send Lesson
const sendingLessonId = ref(null)
const lessonSuccess = ref('')
const showLessonModal = ref(false)
const allLessons = ref([])
const lessonSearch = ref('')
const lessonTypeFilter = ref('')
const lessonDifficultyFilter = ref('')
const selectedLessonId = ref(null)
const lessonTargetId = ref(null)
const lessonTargetType = ref('')
const lessonTargetName = ref('')

const lessonTypes = computed(() => {
  const types = new Set(allLessons.value.map(l => l.lesson_type))
  return [...types].sort()
})

const filteredLessons = computed(() => {
  let result = allLessons.value
  if (lessonTypeFilter.value) {
    result = result.filter(l => l.lesson_type === lessonTypeFilter.value)
  }
  if (lessonDifficultyFilter.value) {
    result = result.filter(l => l.difficulty === lessonDifficultyFilter.value)
  }
  if (lessonSearch.value) {
    const q = lessonSearch.value.toLowerCase()
    result = result.filter(l =>
      l.title.toLowerCase().includes(q) || l.content.toLowerCase().includes(q)
    )
  }
  return result
})

function formatLessonType(type) {
  return type.replace(/_/g, ' ').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

async function loadLessons() {
  if (allLessons.value.length > 0) return
  const { data } = await supabase.from('investment_lessons').select('*').order('lesson_type').order('title')
  allLessons.value = data || []
}

function openLessonModal(ownerId, ownerType, name) {
  lessonTargetId.value = ownerId
  lessonTargetType.value = ownerType
  lessonTargetName.value = name
  selectedLessonId.value = null
  lessonSearch.value = ''
  lessonTypeFilter.value = ''
  lessonDifficultyFilter.value = ''
  loadLessons()
  showLessonModal.value = true
}

async function confirmSendLesson(lessonId) {
  sendingLessonId.value = lessonTargetId.value
  lessonSuccess.value = ''
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    const body = { owner_id: lessonTargetId.value, owner_type: lessonTargetType.value }
    if (lessonId) body.lesson_id = lessonId
    const res = await fetch('/api/send-lesson', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`
      },
      body: JSON.stringify(body)
    })
    const result = await res.json()
    if (res.ok) {
      lessonSuccess.value = `Lesson sent to ${lessonTargetName.value}: "${result.lesson_title}" (${result.difficulty})`
      showLessonModal.value = false
    } else {
      lessonSuccess.value = `Error: ${result.error || 'Failed to send lesson'}`
    }
    setTimeout(() => { lessonSuccess.value = '' }, 5000)
  } finally {
    sendingLessonId.value = null
  }
}

// Delete Group
const showDeleteGroupModal = ref(false)
const deleteGroupTarget = ref(null)
const deletingGroup = ref(false)

function openDeleteGroupModal(group) {
  deleteGroupTarget.value = group
  showDeleteGroupModal.value = true
}

async function handleDeleteGroup() {
  if (!deleteGroupTarget.value) return
  deletingGroup.value = true
  try {
    const groupId = deleteGroupTarget.value.id

    // Unassign members
    await supabase
      .from('class_memberships')
      .update({ group_id: null })
      .eq('group_id', groupId)

    // Clear the group's holdings and retire its funds
    const { error: retireError } = await supabase.rpc('retire_group_portfolios', { p_group_id: groupId })
    if (retireError) {
      awardSuccess.value = `Error: ${retireError.message}`
      return
    }

    // Delete the group
    await supabase.from('groups').delete().eq('id', groupId)

    showDeleteGroupModal.value = false
    await teacher.loadTeacherData()
    await refreshGroups()
  } finally {
    deletingGroup.value = false
  }
}

// Fund visibility management
const classFunds = ref([])

async function loadClassFunds() {
  const cls = currentClass.value
  if (!cls) return
  // Get distinct fund_number/fund_name combinations for this class
  const groupIds = rankedGroups.value.map(g => g.id)
  classFunds.value = []
  if (!groupIds.length) return
  const { data } = await supabase
    .from('portfolios')
    .select('fund_number, fund_name, hidden')
    .eq('owner_type', 'group')
    .in('owner_id', groupIds)
    .or('status.eq.active,status.is.null')
    .order('fund_number')
  if (!data) return
  // Deduplicate by fund_number
  const seen = new Map()
  for (const p of data) {
    if (!seen.has(p.fund_number)) seen.set(p.fund_number, p)
  }
  classFunds.value = [...seen.values()]
}

async function toggleFundVisibility(fund) {
  const newHidden = !fund.hidden
  const { error } = await supabase.rpc('set_class_fund_state', {
    p_class_id: currentClass.value.id, p_fund_number: fund.fund_number, p_hidden: newHidden
  })
  if (error) {
    awardSuccess.value = `Error: ${error.message}`
    return
  }
  fund.hidden = newHidden
  awardSuccess.value = newHidden
    ? `"${fund.fund_name || 'Fund ' + fund.fund_number}" hidden from leaderboard`
    : `"${fund.fund_name || 'Fund ' + fund.fund_number}" now visible on leaderboard`
  setTimeout(() => { awardSuccess.value = '' }, 3000)
}

// Open New Fund for Class
const showOpenFundModal = ref(false)
const openingFund = ref(false)
const openFundForm = ref({ name: '', thesis: '', cash: 100000 })

async function handleOpenClassFund() {
  const cls = currentClass.value
  if (!cls) return
  openingFund.value = true
  try {
    const { error } = await supabase.rpc('open_class_fund', {
      p_class_id: cls.id,
      p_fund_name: openFundForm.value.name.trim(),
      p_thesis: openFundForm.value.thesis.trim() || null,
      p_starting_cash: openFundForm.value.cash || 100000
    })
    if (error) {
      awardSuccess.value = `Error: ${error.message}`
      setTimeout(() => { awardSuccess.value = '' }, 5000)
      return
    }
    showOpenFundModal.value = false
    openFundForm.value = { name: '', thesis: '', cash: 100000 }
    awardSuccess.value = 'New fund opened for all groups!'
    setTimeout(() => { awardSuccess.value = '' }, 5000)
    // Reload data
    await refreshGroups()
    loadClassFunds()
  } finally {
    openingFund.value = false
  }
}

async function loadGroupDetails() {
  await refreshGroups()
  loadClassFunds()

  // Load holdings and student funds for each group
  for (const group of rankedGroups.value) {
    groupHoldings[group.id] = await teacher.getGroupHoldings(group.id)

    // Load personal funds for each member
    const funds = []
    for (const member of (group.members || [])) {
      const { data: memberFunds } = await supabase
        .from('portfolios')
        .select('*')
        .eq('owner_type', 'user')
        .eq('owner_id', member.user_id || member.id)
        .or('status.eq.active,status.is.null')
        .order('fund_number', { ascending: true })
      for (const f of (memberFunds || [])) {
        funds.push({ ...f, studentName: member.name })
      }
    }
    studentFunds[group.id] = funds
  }
}

onMounted(async () => {
  await teacher.loadTeacherData()
  await loadGroupDetails()
  loading.value = false
})

watch(() => currentClass.value?.id, async (next, prev) => {
  if (!prev || next === prev) return
  loading.value = true
  expandedGroups.value = new Set()
  await loadGroupDetails()
  loading.value = false
})

function openKickModal(student) {
  kickTarget.value = student
  kickStudentName.value = student.name
  showKickModal.value = true
}

async function confirmKickFromGroup() {
  if (kickTarget.value) {
    await teacher.kickFromGroup(kickTarget.value.id)
    await refreshGroups()
  }
  showKickModal.value = false
  kickTarget.value = null
}

async function confirmKick() {
  if (kickTarget.value) {
    await teacher.kickStudent(kickTarget.value.id, kickTarget.value.class_id, kickTarget.value.email)
    await refreshGroups()
  }
  showKickModal.value = false
  kickTarget.value = null
}

function openAwardModal(group) {
  awardGroupId.value = group.id
  awardGroupName.value = group.name
  awardType.value = "add"
  awardAmount.value = null
  awardTargetId.value = null
  awardFundOptions.value = studentFunds[group.id] || []
  showAwardModal.value = true
}

async function confirmAward() {
  if (!awardAmount.value || awardAmount.value <= 0) return
  const finalAmount = awardType.value === "subtract" ? -awardAmount.value : awardAmount.value

  if (awardTargetId.value) {
    // Award to a specific student fund — cash and starting cash move together
    const { error } = await supabase.rpc('award_cash', { p_portfolio_id: awardTargetId.value, p_amount: finalAmount })
    awardSuccess.value = error
      ? `Error: ${error.message}`
      : `${awardType.value === 'add' ? 'Added' : 'Subtracted'} $${awardAmount.value.toLocaleString()} ${awardType.value === 'add' ? 'to' : 'from'} student fund!`
  } else {
    // Award to group portfolio
    const result = await teacher.awardBonusCash(awardGroupId.value, finalAmount)
    awardSuccess.value = result?.error ? `Error: ${result.error}` : `${awardType.value === 'add' ? 'Added' : 'Subtracted'} $${awardAmount.value.toLocaleString()} ${awardType.value === 'add' ? 'to' : 'from'} ${awardGroupName.value}!`
  }
  showAwardModal.value = false
  await refreshGroups()
  setTimeout(() => { awardSuccess.value = '' }, 5000)
}

async function handleAssign(student) {
  const target = assignTargets[student.id]
  if (!target) return
  assignError.value = ""

  if (target === '__new__') {
    const name = newGroupNames[student.id]?.trim()
    if (!name) return
    const cls = currentClass.value
    if (!cls) return
    const result = await teacher.createGroup(cls.id, name)
    if (result.error) { assignError.value = result.error; return }
    const r2 = await teacher.assignStudentToGroup(student.id, result.group.id)
    if (r2?.error) { assignError.value = r2.error; return }
    delete newGroupNames[student.id]
  } else {
    const result = await teacher.assignStudentToGroup(student.id, target)
    if (result?.error) {
      console.error("Assign failed:", result.error)
      assignError.value = result.error
      return
    }
  }

  delete assignTargets[student.id]
  await refreshGroups()
}

function otherGroups(currentGroupId) {
  return classGroups.value.filter(g => g.id !== currentGroupId)
}

async function handleTransfer(student, fromGroupId, toGroupId) {
  if (!toGroupId) return
  await teacher.moveStudentToGroup(student.id, toGroupId)
  await refreshGroups()
}
</script>
