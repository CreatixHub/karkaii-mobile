import React from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';

import type { TeacherStatus } from '@/services/api/staffApi';

/**
 * Employment status chooser used inside Edit Teacher. It only holds the selection: the status is saved
 * together with the other fields by the form's single "Save changes" button.
 */
interface Props {
  savedStatus: string;
  selected: string;
  onSelect: (status: TeacherStatus) => void;
  leftOn: string;
  onLeftOn: (value: string) => void;
  leftReason: string;
  onLeftReason: (value: string) => void;
  disabled?: boolean;
}

export const STATUS_OPTIONS: {
  value: TeacherStatus;
  label: string;
  description: string;
}[] = [
  {
    value: 'active',
    label: 'Active',
    description: 'Restore normal employment access',
  },
  {
    value: 'inactive',
    label: 'Inactive',
    description: 'Disable school access and attendance marking',
  },
  {
    value: 'on_leave',
    label: 'On Leave',
    description: 'Temporarily unavailable for regular duties',
  },
  {
    value: 'suspended',
    label: 'Suspended',
    description: 'Restrict school access and attendance marking',
  },
  {
    value: 'left',
    label: 'Left School',
    description: 'Preserve records and restrict school access',
  },
];

export const isRestrictedStatus = (status: string) =>
  status === 'inactive' || status === 'suspended' || status === 'left';

export function TeacherStatusPanel({
  savedStatus,
  selected,
  onSelect,
  leftOn,
  onLeftOn,
  leftReason,
  onLeftReason,
  disabled = false,
}: Props) {
  const changed = selected !== savedStatus;
  const blocked = isRestrictedStatus(selected);

  return (
    <View className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-[#211D30]">
      <Text className="text-base font-bold text-slate-900 dark:text-white">
        Employment Status
      </Text>

      <Text className="mt-1 text-sm text-slate-500">
        Manage teacher employment and school access. Saved with Save changes.
      </Text>

      <View className="mt-3 rounded-xl bg-slate-100 p-3 dark:bg-[#2a2540]">
        <Text className="text-xs text-slate-500">Current Status</Text>

        <Text className="mt-1 font-semibold capitalize text-slate-900 dark:text-white">
          {savedStatus.replace(/_/g, ' ')}
        </Text>
      </View>

      <View className="mt-4 gap-2">
        {STATUS_OPTIONS.map((item) => {
          const checked = selected === item.value;

          return (
            <Pressable
              key={item.value}
              disabled={disabled}
              accessibilityRole="radio"
              accessibilityState={{ checked, disabled }}
              onPress={() => onSelect(item.value)}
              className={
                checked
                  ? 'rounded-xl border border-blue-600 bg-blue-50 p-3 dark:bg-[#1d2450]'
                  : 'rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-[#211D30]'
              }
            >
              <View className="flex-row items-center gap-3">
                <View
                  className={
                    checked
                      ? 'h-5 w-5 items-center justify-center rounded-full border-2 border-blue-600'
                      : 'h-5 w-5 rounded-full border-2 border-slate-300'
                  }
                >
                  {checked && (
                    <View className="h-2.5 w-2.5 rounded-full bg-blue-600" />
                  )}
                </View>

                <View className="flex-1">
                  <Text className="font-semibold text-slate-900 dark:text-white">
                    {item.label}
                  </Text>

                  <Text className="mt-1 text-xs text-slate-500">
                    {item.description}
                  </Text>
                </View>
              </View>
            </Pressable>
          );
        })}
      </View>

      {selected === 'left' && changed && (
        <View className="mt-4 gap-2">
          <Text className="text-sm font-semibold text-slate-700 dark:text-white">
            Last Working Date *
          </Text>

          <TextInput
            value={leftOn}
            onChangeText={onLeftOn}
            editable={!disabled}
            placeholder="YYYY-MM-DD"
            maxLength={10}
            autoCapitalize="none"
            className="rounded-xl border border-slate-300 p-3 text-slate-900 dark:text-white"
          />

          <Text className="mt-2 text-sm font-semibold text-slate-700 dark:text-white">
            Leaving Reason (Optional)
          </Text>

          <TextInput
            value={leftReason}
            onChangeText={onLeftReason}
            editable={!disabled}
            placeholder="Enter leaving reason"
            multiline
            maxLength={300}
            className="min-h-20 rounded-xl border border-slate-300 p-3 text-slate-900 dark:text-white"
          />
        </View>
      )}

      {blocked && changed && (
        <View className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <Text className="font-semibold text-amber-800">Important</Text>

          <Text className="mt-1 text-xs text-amber-800">
            School access and attendance marking will be restricted once you
            save. Existing teacher records will be preserved.
          </Text>
        </View>
      )}
    </View>
  );
}
