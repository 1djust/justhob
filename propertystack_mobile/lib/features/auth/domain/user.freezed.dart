// coverage:ignore-file
// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'user.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

T _$identity<T>(T value) => value;

final _privateConstructorUsedError = UnsupportedError(
    'It seems like you constructed your class using `MyClass._()`. This constructor is only meant to be used by freezed and you are not supposed to need it nor use it.\nPlease check the documentation here for more information: https://github.com/rrousselGit/freezed#adding-getters-and-methods-to-our-models');

User _$UserFromJson(Map<String, dynamic> json) {
  return _User.fromJson(json);
}

/// @nodoc
mixin _$User {
  String get id => throw _privateConstructorUsedError;
  String get email => throw _privateConstructorUsedError;
  String? get name => throw _privateConstructorUsedError;
  String? get address => throw _privateConstructorUsedError;
  String? get occupation => throw _privateConstructorUsedError;
  String? get signatureUrl => throw _privateConstructorUsedError;
  List<WorkspaceMember> get workspaces => throw _privateConstructorUsedError;
  bool get mustChangePassword => throw _privateConstructorUsedError;
  bool get isOnboarded => throw _privateConstructorUsedError;
  String? get role => throw _privateConstructorUsedError;
  String? get globalRole => throw _privateConstructorUsedError;
  String? get workspaceId => throw _privateConstructorUsedError;
  String? get bankCode => throw _privateConstructorUsedError;
  String? get accountNumber => throw _privateConstructorUsedError;
  String? get accountName => throw _privateConstructorUsedError;

  /// Serializes this User to a JSON map.
  Map<String, dynamic> toJson() => throw _privateConstructorUsedError;

  /// Create a copy of User
  /// with the given fields replaced by the non-null parameter values.
  @JsonKey(includeFromJson: false, includeToJson: false)
  $UserCopyWith<User> get copyWith => throw _privateConstructorUsedError;
}

/// @nodoc
abstract class $UserCopyWith<$Res> {
  factory $UserCopyWith(User value, $Res Function(User) then) =
      _$UserCopyWithImpl<$Res, User>;
  @useResult
  $Res call(
      {String id,
      String email,
      String? name,
      String? address,
      String? occupation,
      String? signatureUrl,
      List<WorkspaceMember> workspaces,
      bool mustChangePassword,
      bool isOnboarded,
      String? role,
      String? globalRole,
      String? workspaceId,
      String? bankCode,
      String? accountNumber,
      String? accountName});
}

/// @nodoc
class _$UserCopyWithImpl<$Res, $Val extends User>
    implements $UserCopyWith<$Res> {
  _$UserCopyWithImpl(this._value, this._then);

  // ignore: unused_field
  final $Val _value;
  // ignore: unused_field
  final $Res Function($Val) _then;

  /// Create a copy of User
  /// with the given fields replaced by the non-null parameter values.
  @pragma('vm:prefer-inline')
  @override
  $Res call({
    Object? id = null,
    Object? email = null,
    Object? name = freezed,
    Object? address = freezed,
    Object? occupation = freezed,
    Object? signatureUrl = freezed,
    Object? workspaces = null,
    Object? mustChangePassword = null,
    Object? isOnboarded = null,
    Object? role = freezed,
    Object? globalRole = freezed,
    Object? workspaceId = freezed,
    Object? bankCode = freezed,
    Object? accountNumber = freezed,
    Object? accountName = freezed,
  }) {
    return _then(_value.copyWith(
      id: null == id
          ? _value.id
          : id // ignore: cast_nullable_to_non_nullable
              as String,
      email: null == email
          ? _value.email
          : email // ignore: cast_nullable_to_non_nullable
              as String,
      name: freezed == name
          ? _value.name
          : name // ignore: cast_nullable_to_non_nullable
              as String?,
      address: freezed == address
          ? _value.address
          : address // ignore: cast_nullable_to_non_nullable
              as String?,
      occupation: freezed == occupation
          ? _value.occupation
          : occupation // ignore: cast_nullable_to_non_nullable
              as String?,
      signatureUrl: freezed == signatureUrl
          ? _value.signatureUrl
          : signatureUrl // ignore: cast_nullable_to_non_nullable
              as String?,
      workspaces: null == workspaces
          ? _value.workspaces
          : workspaces // ignore: cast_nullable_to_non_nullable
              as List<WorkspaceMember>,
      mustChangePassword: null == mustChangePassword
          ? _value.mustChangePassword
          : mustChangePassword // ignore: cast_nullable_to_non_nullable
              as bool,
      isOnboarded: null == isOnboarded
          ? _value.isOnboarded
          : isOnboarded // ignore: cast_nullable_to_non_nullable
              as bool,
      role: freezed == role
          ? _value.role
          : role // ignore: cast_nullable_to_non_nullable
              as String?,
      globalRole: freezed == globalRole
          ? _value.globalRole
          : globalRole // ignore: cast_nullable_to_non_nullable
              as String?,
      workspaceId: freezed == workspaceId
          ? _value.workspaceId
          : workspaceId // ignore: cast_nullable_to_non_nullable
              as String?,
      bankCode: freezed == bankCode
          ? _value.bankCode
          : bankCode // ignore: cast_nullable_to_non_nullable
              as String?,
      accountNumber: freezed == accountNumber
          ? _value.accountNumber
          : accountNumber // ignore: cast_nullable_to_non_nullable
              as String?,
      accountName: freezed == accountName
          ? _value.accountName
          : accountName // ignore: cast_nullable_to_non_nullable
              as String?,
    ) as $Val);
  }
}

/// @nodoc
abstract class _$$UserImplCopyWith<$Res> implements $UserCopyWith<$Res> {
  factory _$$UserImplCopyWith(
          _$UserImpl value, $Res Function(_$UserImpl) then) =
      __$$UserImplCopyWithImpl<$Res>;
  @override
  @useResult
  $Res call(
      {String id,
      String email,
      String? name,
      String? address,
      String? occupation,
      String? signatureUrl,
      List<WorkspaceMember> workspaces,
      bool mustChangePassword,
      bool isOnboarded,
      String? role,
      String? globalRole,
      String? workspaceId,
      String? bankCode,
      String? accountNumber,
      String? accountName});
}

/// @nodoc
class __$$UserImplCopyWithImpl<$Res>
    extends _$UserCopyWithImpl<$Res, _$UserImpl>
    implements _$$UserImplCopyWith<$Res> {
  __$$UserImplCopyWithImpl(_$UserImpl _value, $Res Function(_$UserImpl) _then)
      : super(_value, _then);

  /// Create a copy of User
  /// with the given fields replaced by the non-null parameter values.
  @pragma('vm:prefer-inline')
  @override
  $Res call({
    Object? id = null,
    Object? email = null,
    Object? name = freezed,
    Object? address = freezed,
    Object? occupation = freezed,
    Object? signatureUrl = freezed,
    Object? workspaces = null,
    Object? mustChangePassword = null,
    Object? isOnboarded = null,
    Object? role = freezed,
    Object? globalRole = freezed,
    Object? workspaceId = freezed,
    Object? bankCode = freezed,
    Object? accountNumber = freezed,
    Object? accountName = freezed,
  }) {
    return _then(_$UserImpl(
      id: null == id
          ? _value.id
          : id // ignore: cast_nullable_to_non_nullable
              as String,
      email: null == email
          ? _value.email
          : email // ignore: cast_nullable_to_non_nullable
              as String,
      name: freezed == name
          ? _value.name
          : name // ignore: cast_nullable_to_non_nullable
              as String?,
      address: freezed == address
          ? _value.address
          : address // ignore: cast_nullable_to_non_nullable
              as String?,
      occupation: freezed == occupation
          ? _value.occupation
          : occupation // ignore: cast_nullable_to_non_nullable
              as String?,
      signatureUrl: freezed == signatureUrl
          ? _value.signatureUrl
          : signatureUrl // ignore: cast_nullable_to_non_nullable
              as String?,
      workspaces: null == workspaces
          ? _value._workspaces
          : workspaces // ignore: cast_nullable_to_non_nullable
              as List<WorkspaceMember>,
      mustChangePassword: null == mustChangePassword
          ? _value.mustChangePassword
          : mustChangePassword // ignore: cast_nullable_to_non_nullable
              as bool,
      isOnboarded: null == isOnboarded
          ? _value.isOnboarded
          : isOnboarded // ignore: cast_nullable_to_non_nullable
              as bool,
      role: freezed == role
          ? _value.role
          : role // ignore: cast_nullable_to_non_nullable
              as String?,
      globalRole: freezed == globalRole
          ? _value.globalRole
          : globalRole // ignore: cast_nullable_to_non_nullable
              as String?,
      workspaceId: freezed == workspaceId
          ? _value.workspaceId
          : workspaceId // ignore: cast_nullable_to_non_nullable
              as String?,
      bankCode: freezed == bankCode
          ? _value.bankCode
          : bankCode // ignore: cast_nullable_to_non_nullable
              as String?,
      accountNumber: freezed == accountNumber
          ? _value.accountNumber
          : accountNumber // ignore: cast_nullable_to_non_nullable
              as String?,
      accountName: freezed == accountName
          ? _value.accountName
          : accountName // ignore: cast_nullable_to_non_nullable
              as String?,
    ));
  }
}

/// @nodoc
@JsonSerializable()
class _$UserImpl implements _User {
  const _$UserImpl(
      {required this.id,
      required this.email,
      this.name,
      this.address,
      this.occupation,
      this.signatureUrl,
      final List<WorkspaceMember> workspaces = const [],
      this.mustChangePassword = false,
      this.isOnboarded = true,
      this.role,
      this.globalRole,
      this.workspaceId,
      this.bankCode,
      this.accountNumber,
      this.accountName})
      : _workspaces = workspaces;

  factory _$UserImpl.fromJson(Map<String, dynamic> json) =>
      _$$UserImplFromJson(json);

  @override
  final String id;
  @override
  final String email;
  @override
  final String? name;
  @override
  final String? address;
  @override
  final String? occupation;
  @override
  final String? signatureUrl;
  final List<WorkspaceMember> _workspaces;
  @override
  @JsonKey()
  List<WorkspaceMember> get workspaces {
    if (_workspaces is EqualUnmodifiableListView) return _workspaces;
    // ignore: implicit_dynamic_type
    return EqualUnmodifiableListView(_workspaces);
  }

  @override
  @JsonKey()
  final bool mustChangePassword;
  @override
  @JsonKey()
  final bool isOnboarded;
  @override
  final String? role;
  @override
  final String? globalRole;
  @override
  final String? workspaceId;
  @override
  final String? bankCode;
  @override
  final String? accountNumber;
  @override
  final String? accountName;

  @override
  String toString() {
    return 'User(id: $id, email: $email, name: $name, address: $address, occupation: $occupation, signatureUrl: $signatureUrl, workspaces: $workspaces, mustChangePassword: $mustChangePassword, isOnboarded: $isOnboarded, role: $role, globalRole: $globalRole, workspaceId: $workspaceId, bankCode: $bankCode, accountNumber: $accountNumber, accountName: $accountName)';
  }

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other.runtimeType == runtimeType &&
            other is _$UserImpl &&
            (identical(other.id, id) || other.id == id) &&
            (identical(other.email, email) || other.email == email) &&
            (identical(other.name, name) || other.name == name) &&
            (identical(other.address, address) || other.address == address) &&
            (identical(other.occupation, occupation) ||
                other.occupation == occupation) &&
            (identical(other.signatureUrl, signatureUrl) ||
                other.signatureUrl == signatureUrl) &&
            const DeepCollectionEquality()
                .equals(other._workspaces, _workspaces) &&
            (identical(other.mustChangePassword, mustChangePassword) ||
                other.mustChangePassword == mustChangePassword) &&
            (identical(other.isOnboarded, isOnboarded) ||
                other.isOnboarded == isOnboarded) &&
            (identical(other.role, role) || other.role == role) &&
            (identical(other.globalRole, globalRole) ||
                other.globalRole == globalRole) &&
            (identical(other.workspaceId, workspaceId) ||
                other.workspaceId == workspaceId) &&
            (identical(other.bankCode, bankCode) ||
                other.bankCode == bankCode) &&
            (identical(other.accountNumber, accountNumber) ||
                other.accountNumber == accountNumber) &&
            (identical(other.accountName, accountName) ||
                other.accountName == accountName));
  }

  @JsonKey(includeFromJson: false, includeToJson: false)
  @override
  int get hashCode => Object.hash(
      runtimeType,
      id,
      email,
      name,
      address,
      occupation,
      signatureUrl,
      const DeepCollectionEquality().hash(_workspaces),
      mustChangePassword,
      isOnboarded,
      role,
      globalRole,
      workspaceId,
      bankCode,
      accountNumber,
      accountName);

  /// Create a copy of User
  /// with the given fields replaced by the non-null parameter values.
  @JsonKey(includeFromJson: false, includeToJson: false)
  @override
  @pragma('vm:prefer-inline')
  _$$UserImplCopyWith<_$UserImpl> get copyWith =>
      __$$UserImplCopyWithImpl<_$UserImpl>(this, _$identity);

  @override
  Map<String, dynamic> toJson() {
    return _$$UserImplToJson(
      this,
    );
  }
}

abstract class _User implements User {
  const factory _User(
      {required final String id,
      required final String email,
      final String? name,
      final String? address,
      final String? occupation,
      final String? signatureUrl,
      final List<WorkspaceMember> workspaces,
      final bool mustChangePassword,
      final bool isOnboarded,
      final String? role,
      final String? globalRole,
      final String? workspaceId,
      final String? bankCode,
      final String? accountNumber,
      final String? accountName}) = _$UserImpl;

  factory _User.fromJson(Map<String, dynamic> json) = _$UserImpl.fromJson;

  @override
  String get id;
  @override
  String get email;
  @override
  String? get name;
  @override
  String? get address;
  @override
  String? get occupation;
  @override
  String? get signatureUrl;
  @override
  List<WorkspaceMember> get workspaces;
  @override
  bool get mustChangePassword;
  @override
  bool get isOnboarded;
  @override
  String? get role;
  @override
  String? get globalRole;
  @override
  String? get workspaceId;
  @override
  String? get bankCode;
  @override
  String? get accountNumber;
  @override
  String? get accountName;

  /// Create a copy of User
  /// with the given fields replaced by the non-null parameter values.
  @override
  @JsonKey(includeFromJson: false, includeToJson: false)
  _$$UserImplCopyWith<_$UserImpl> get copyWith =>
      throw _privateConstructorUsedError;
}
