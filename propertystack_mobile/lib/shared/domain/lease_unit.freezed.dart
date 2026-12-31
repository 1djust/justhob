// coverage:ignore-file
// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'lease_unit.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

T _$identity<T>(T value) => value;

final _privateConstructorUsedError = UnsupportedError(
    'It seems like you constructed your class using `MyClass._()`. This constructor is only meant to be used by freezed and you are not supposed to need it nor use it.\nPlease check the documentation here for more information: https://github.com/rrousselGit/freezed#adding-getters-and-methods-to-our-models');

LeaseUnit _$LeaseUnitFromJson(Map<String, dynamic> json) {
  return _LeaseUnit.fromJson(json);
}

/// @nodoc
mixin _$LeaseUnit {
  String? get id => throw _privateConstructorUsedError;
  String? get unitNumber => throw _privateConstructorUsedError;
  String? get type => throw _privateConstructorUsedError;
  String? get status => throw _privateConstructorUsedError;

  /// Serializes this LeaseUnit to a JSON map.
  Map<String, dynamic> toJson() => throw _privateConstructorUsedError;

  /// Create a copy of LeaseUnit
  /// with the given fields replaced by the non-null parameter values.
  @JsonKey(includeFromJson: false, includeToJson: false)
  $LeaseUnitCopyWith<LeaseUnit> get copyWith =>
      throw _privateConstructorUsedError;
}

/// @nodoc
abstract class $LeaseUnitCopyWith<$Res> {
  factory $LeaseUnitCopyWith(LeaseUnit value, $Res Function(LeaseUnit) then) =
      _$LeaseUnitCopyWithImpl<$Res, LeaseUnit>;
  @useResult
  $Res call({String? id, String? unitNumber, String? type, String? status});
}

/// @nodoc
class _$LeaseUnitCopyWithImpl<$Res, $Val extends LeaseUnit>
    implements $LeaseUnitCopyWith<$Res> {
  _$LeaseUnitCopyWithImpl(this._value, this._then);

  // ignore: unused_field
  final $Val _value;
  // ignore: unused_field
  final $Res Function($Val) _then;

  /// Create a copy of LeaseUnit
  /// with the given fields replaced by the non-null parameter values.
  @pragma('vm:prefer-inline')
  @override
  $Res call({
    Object? id = freezed,
    Object? unitNumber = freezed,
    Object? type = freezed,
    Object? status = freezed,
  }) {
    return _then(_value.copyWith(
      id: freezed == id
          ? _value.id
          : id // ignore: cast_nullable_to_non_nullable
              as String?,
      unitNumber: freezed == unitNumber
          ? _value.unitNumber
          : unitNumber // ignore: cast_nullable_to_non_nullable
              as String?,
      type: freezed == type
          ? _value.type
          : type // ignore: cast_nullable_to_non_nullable
              as String?,
      status: freezed == status
          ? _value.status
          : status // ignore: cast_nullable_to_non_nullable
              as String?,
    ) as $Val);
  }
}

/// @nodoc
abstract class _$$LeaseUnitImplCopyWith<$Res>
    implements $LeaseUnitCopyWith<$Res> {
  factory _$$LeaseUnitImplCopyWith(
          _$LeaseUnitImpl value, $Res Function(_$LeaseUnitImpl) then) =
      __$$LeaseUnitImplCopyWithImpl<$Res>;
  @override
  @useResult
  $Res call({String? id, String? unitNumber, String? type, String? status});
}

/// @nodoc
class __$$LeaseUnitImplCopyWithImpl<$Res>
    extends _$LeaseUnitCopyWithImpl<$Res, _$LeaseUnitImpl>
    implements _$$LeaseUnitImplCopyWith<$Res> {
  __$$LeaseUnitImplCopyWithImpl(
      _$LeaseUnitImpl _value, $Res Function(_$LeaseUnitImpl) _then)
      : super(_value, _then);

  /// Create a copy of LeaseUnit
  /// with the given fields replaced by the non-null parameter values.
  @pragma('vm:prefer-inline')
  @override
  $Res call({
    Object? id = freezed,
    Object? unitNumber = freezed,
    Object? type = freezed,
    Object? status = freezed,
  }) {
    return _then(_$LeaseUnitImpl(
      id: freezed == id
          ? _value.id
          : id // ignore: cast_nullable_to_non_nullable
              as String?,
      unitNumber: freezed == unitNumber
          ? _value.unitNumber
          : unitNumber // ignore: cast_nullable_to_non_nullable
              as String?,
      type: freezed == type
          ? _value.type
          : type // ignore: cast_nullable_to_non_nullable
              as String?,
      status: freezed == status
          ? _value.status
          : status // ignore: cast_nullable_to_non_nullable
              as String?,
    ));
  }
}

/// @nodoc
@JsonSerializable()
class _$LeaseUnitImpl implements _LeaseUnit {
  const _$LeaseUnitImpl({this.id, this.unitNumber, this.type, this.status});

  factory _$LeaseUnitImpl.fromJson(Map<String, dynamic> json) =>
      _$$LeaseUnitImplFromJson(json);

  @override
  final String? id;
  @override
  final String? unitNumber;
  @override
  final String? type;
  @override
  final String? status;

  @override
  String toString() {
    return 'LeaseUnit(id: $id, unitNumber: $unitNumber, type: $type, status: $status)';
  }

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other.runtimeType == runtimeType &&
            other is _$LeaseUnitImpl &&
            (identical(other.id, id) || other.id == id) &&
            (identical(other.unitNumber, unitNumber) ||
                other.unitNumber == unitNumber) &&
            (identical(other.type, type) || other.type == type) &&
            (identical(other.status, status) || other.status == status));
  }

  @JsonKey(includeFromJson: false, includeToJson: false)
  @override
  int get hashCode => Object.hash(runtimeType, id, unitNumber, type, status);

  /// Create a copy of LeaseUnit
  /// with the given fields replaced by the non-null parameter values.
  @JsonKey(includeFromJson: false, includeToJson: false)
  @override
  @pragma('vm:prefer-inline')
  _$$LeaseUnitImplCopyWith<_$LeaseUnitImpl> get copyWith =>
      __$$LeaseUnitImplCopyWithImpl<_$LeaseUnitImpl>(this, _$identity);

  @override
  Map<String, dynamic> toJson() {
    return _$$LeaseUnitImplToJson(
      this,
    );
  }
}

abstract class _LeaseUnit implements LeaseUnit {
  const factory _LeaseUnit(
      {final String? id,
      final String? unitNumber,
      final String? type,
      final String? status}) = _$LeaseUnitImpl;

  factory _LeaseUnit.fromJson(Map<String, dynamic> json) =
      _$LeaseUnitImpl.fromJson;

  @override
  String? get id;
  @override
  String? get unitNumber;
  @override
  String? get type;
  @override
  String? get status;

  /// Create a copy of LeaseUnit
  /// with the given fields replaced by the non-null parameter values.
  @override
  @JsonKey(includeFromJson: false, includeToJson: false)
  _$$LeaseUnitImplCopyWith<_$LeaseUnitImpl> get copyWith =>
      throw _privateConstructorUsedError;
}
